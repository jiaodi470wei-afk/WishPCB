#pragma once
#include <stdint.h>

/* Portable control logic. Call motion_tick once per millisecond with actual
 * hardware counts. No clock, GPIO, serial or sleep functions inside this file. */
#ifndef ENABLE_DRIVE
#define ENABLE_DRIVE 0
#endif
#if ENABLE_DRIVE != 0 && ENABLE_DRIVE != 1
#error ENABLE_DRIVE must be 0 or 1
#endif
#define CONTROL_MS 10
#define QUIET_MS 150
#define DUTY_CAP 850
#define SLEW 12
#define MIN_RPM ((120000u + CPR*FEEDBACK_MS - 1u) / (CPR*FEEDBACK_MS))
_Static_assert(AXES==1 || AXES==2,"axis map");
_Static_assert(CPR>=64 && MAX_RPM*CPR<=600000u,"encoder rate");
_Static_assert(TIMEOUT_MS>=150 && FEEDBACK_MS>=150 && MIN_RPM<=MAX_RPM,"timing");
enum state { OFF=0, PREPARE, CLOCK_HIGH, ACTIVE };
enum trip { OK=0, STOP_CMD, LINK_LOSS, BAD_FRAME, SEQUENCE, INTERLOCK, DRIVER,
    LOST_A, LOST_B, REVERSED_A, REVERSED_B, FAST_A, FAST_B, OVERRUN, KEY_STOP, NOT_ZERO, NOT_QUIET };
enum op { IDLE_CMD=0x10, SET_CMD=0x11, DISABLE_CMD=0x1f };

typedef struct {
    uint16_t previous, quiet, missing, reverse_ms;
    int32_t bin, window, integral;
    int16_t history[10], rpm10, request, duty;
    int8_t dir;
    uint8_t wrong, fast;
} Axis;

typedef struct {
    Axis axis[2];
    uint32_t last;
    uint16_t sequence;
    uint8_t have_seq, state, trip, up, down, ready, slot, sub, started;
} Motion;

static inline int32_t magnitude(int32_t v){return v<0?-v:v;}
static inline int sign_of(int32_t v){return (v>0)-(v<0);}
static inline int32_t bound(int32_t v,int32_t lo,int32_t hi){return v<lo?lo:v>hi?hi:v;}
static inline uint16_t age(uint16_t v){return v<60000?v+1:v;}

static inline void disable_drive(Motion *m,uint8_t why){
    m->state=OFF;
    m->trip=why;
    m->up=m->down=m->ready=m->have_seq=0;
    for(unsigned i=0;i<AXES;i++){
        Axis *a=&m->axis[i];
        a->request=a->duty=0;
        a->dir=0;
        a->integral=a->wrong=a->missing=a->fast=a->reverse_ms=0;
    }
}

static inline uint8_t valid_target(int rpm){
    uint32_t speed=(uint32_t)magnitude(rpm);
    return !speed || (speed>=MIN_RPM && speed<=MAX_RPM);
}

/* A transport CRC is an error detector, not an authorization mechanism.
 * A valid STOP is unconditional. A sequence discontinuity disarms both axes.
 * Only a fresh zero heartbeat can begin the independent button handshake. */
static inline void motion_command(Motion *m,uint32_t now,uint8_t op,uint16_t seq,int a,int b){
    if(!ENABLE_DRIVE)return;
    if(op==DISABLE_CMD){disable_drive(m,STOP_CMD);return;}
    if(m->have_seq && (uint32_t)(now-m->last)>=TIMEOUT_MS){
        disable_drive(m,LINK_LOSS);
        return;
    }
    if((op!=IDLE_CMD && op!=SET_CMD) || (op==IDLE_CMD && (a||b)) ||
       !valid_target(a) || !valid_target(b) || (AXES==1 && b)){
        disable_drive(m,BAD_FRAME);return;
    }
    if(m->have_seq && (uint16_t)(m->sequence+1)!=seq){disable_drive(m,SEQUENCE);return;}
    if(m->state!=ACTIVE && op!=IDLE_CMD){disable_drive(m,NOT_ZERO);return;}
    if(m->state==OFF)m->state=PREPARE;
    m->have_seq=1;
    m->sequence=seq;
    m->last=now;
    m->axis[0].request=(int16_t)a;
    m->axis[1].request=(int16_t)b;
}

/* A 100 ms sliding displacement window, refreshed every 10 ms. Unsigned
 * subtraction followed by explicit sign extension supports either wrap. */
static inline int32_t feedback(Axis *a,uint16_t count,int initial,int step,unsigned slot){
    int32_t change=initial?0:(uint16_t)(count-a->previous);
    if(change>=32768)change-=65536;
    a->previous=count;
    a->quiet=change?0:age(a->quiet);
    a->bin+=change;
    if(step){
        /* Bound pathological samples before accumulating a fixed-size history. */
        a->bin=bound(a->bin,-4096,4096);
        a->window+=a->bin-a->history[slot];
        a->history[slot]=(int16_t)a->bin;
        a->bin=0;
        a->rpm10=(int16_t)bound(a->window*6000/(int32_t)CPR,-32767,32767);
    }
    return change;
}

static inline uint8_t regulate(Axis *a,unsigned i,int32_t delta,int step){
    int32_t goal=a->request,dir=sign_of(goal),power=magnitude(a->duty);
    int braking=a->dir && dir!=a->dir;
    if(power){
        const int32_t forward=delta*a->dir;
        if(forward<0)a->wrong=(uint8_t)bound((int32_t)a->wrong-forward,0,255);
        else if(forward>0)a->wrong=0;
        if(a->wrong>=3)return REVERSED_A+i;
        a->missing=forward>0?0:age(a->missing);
        if(a->missing>=FEEDBACK_MS)return LOST_A+i;
    }else{a->wrong=0;a->missing=0;}
    if(braking){
        if(!power && a->quiet>=QUIET_MS){
            a->dir=0;
            a->reverse_ms=0;
            return OK;
        }
        if(!power && ++a->reverse_ms>=1500)return NOT_QUIET;
    }else if(a->dir || !dir)a->reverse_ms=0;
    if(!step)return OK;
    /* Allow quantization of a single 100 ms count, plus a transient margin.
     * The command ceiling is not a mechanical speed guarantee. */
    int32_t limit=MAX_RPM*12+(6000u+CPR-1)/CPR;
    a->fast=magnitude(a->rpm10)>limit?a->fast+1:0;
    if(a->fast>=3)return FAST_A+i;
    if(braking || !dir){
        a->integral=0;
        power=bound(power-SLEW,0,DUTY_CAP);
    }else{
        if(!a->dir){
            if(a->quiet<QUIET_MS){
                if(++a->reverse_ms>=150)return NOT_QUIET;
                return OK;
            }
            a->dir=(int8_t)dir;
            a->reverse_ms=0;
        }
        /* PI with feed-forward, normalized to the requested full-scale rpm.
         * Duty is per mille. Coefficients are commissioning defaults only. */
        int32_t error=(magnitude(goal)*10-a->dir*a->rpm10)*100/(int32_t)MAX_RPM;
        int32_t target=magnitude(goal)*700/(int32_t)MAX_RPM + error/4;
        int32_t sum=bound(a->integral+error,-20000,40000);
        /* Freeze integration against both duty and slew saturation. Otherwise
         * a valid start ramp stores a large positive bias until well past
         * the first speed crossing. Permit integration back into range. */
        int32_t lo=bound(power-SLEW,0,DUTY_CAP);
        int32_t hi=bound(power+SLEW,0,DUTY_CAP);
        int32_t trial=target+sum/100;
        if((trial<=hi || error<0) && (trial>=lo || error>0))a->integral=sum;
        power=bound(target+a->integral/100,lo,hi);
    }
    a->duty=(int16_t)(a->dir*power);
    return OK;
}

static inline void motion_tick(Motion *m,uint32_t now,const uint16_t count[2],uint8_t key,uint8_t gate,uint8_t fault_n){
    int step=++m->sub==CONTROL_MS;
    int32_t delta[2]={0,0};
    int quiet=1;
    for(unsigned i=0;i<AXES;i++){
        delta[i]=feedback(&m->axis[i],count[i],!m->started,step,m->slot);
        if(m->axis[i].quiet<QUIET_MS)quiet=0;
    }
    m->started=1;
    if(step){m->sub=0;m->slot=(m->slot+1)%10;}
    if(!ENABLE_DRIVE || m->state==OFF)return;
    if(!m->have_seq || (uint32_t)(now-m->last)>=TIMEOUT_MS){disable_drive(m,LINK_LOSS);return;}
    if(!fault_n){disable_drive(m,DRIVER);return;}
    if(m->state==CLOCK_HIGH){
        if(!gate){disable_drive(m,INTERLOCK);return;}
        m->state=ACTIVE;
        m->trip=OK;
        m->ready=m->down=m->up=0;
        return;
    }
    if((m->state==ACTIVE)!=!!gate){disable_drive(m,INTERLOCK);return;}
    if(!key){
        m->down=0;
        if(m->up<50)m->up++;
        if(m->up>=50)m->ready=1;
    }else{
        m->up=0;
        if(m->ready && ++m->down>=40){
            if(m->state==ACTIVE){disable_drive(m,KEY_STOP);return;}
            if(!quiet){disable_drive(m,NOT_QUIET);return;}
            m->state=CLOCK_HIGH;
            return;
        }
    }
    if(m->state!=ACTIVE)return;
    for(unsigned i=0;i<AXES;i++){
        uint8_t why=regulate(&m->axis[i],i,delta[i],step);
        if(why){disable_drive(m,why);return;}
    }
}
