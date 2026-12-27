#pragma once
#include <stdint.h>

/* Quasi-static angle between gravity vectors, never yaw. +/-2 g, full
   resolution, typically 256 LSB/g. Keep all products 32 bit even on AVR. */
enum { TILT_OK=8, ZERO_OFF=0, ZERO_BUSY=1, ZERO_SET=2, ZERO_REJECTED=3 };
typedef struct { int16_t x,y,z; } vec3_t;
typedef struct {
    vec3_t ref,first,acc;
    uint32_t since,last,sounded,settle;
    uint16_t angle;
    uint8_t waiting,latched,valid,zero,count;
} tilt_t;

static inline uint32_t tilt_root(uint32_t v) {
    uint32_t n=0,bit=1UL<<30;
    while(bit>v)bit>>=2;
    for(;bit;bit>>=2){
        if(v>=n+bit){v-=n+bit;n=(n>>1)+bit;}
        else n>>=1;
    }
    return n;
}
static inline int32_t tilt_dot(vec3_t a,vec3_t b) {
    return (int32_t)a.x*b.x+(int32_t)a.y*b.y+(int32_t)a.z*b.z;
}
static inline uint8_t gravity_ok(vec3_t a) {
    if(a.x>295||a.x<-295||a.y>295||a.y<-295||a.z>295||a.z<-295)return 0;
    int32_t g2=tilt_dot(a,a);
    return g2>=218L*218 && g2<=295L*295;
}

/* Both arguments must pass gravity_ok. |cross| <= 87025, hence the
   sum of squares after /4 is at most (87025/4)^2. Use the dot sign
   for the far hemisphere, so 0, 90 and 180 degrees stay distinct. */
static inline uint16_t tilt_angle(vec3_t a,vec3_t b) {
    int32_t u=((int32_t)a.y*b.z-(int32_t)a.z*b.y)/4;
    int32_t v=((int32_t)a.z*b.x-(int32_t)a.x*b.z)/4;
    int32_t w=((int32_t)a.x*b.y-(int32_t)a.y*b.x)/4;
    int32_t dot=tilt_dot(a,b);
    int32_t y=(int32_t)tilt_root((uint32_t)(u*u+v*v+w*w))*4;
    int32_t x=(dot<0?-dot:dot),z=0;
    /* Vectoring CORDIC. atan(2^-i) in 1/10000 degrees. The target
       GCC compilers use arithmetic right shift for signed integers. */
    static const int32_t angle[]={450000,265651,140362,71250,35763,17899,8952,4476,
                                  2238,1119,560,280,140,70,35,17,9,4};
    x*=4096L;y*=4096L;
    for(uint8_t i=0;i<sizeof(angle)/sizeof(angle[0]) && y;i++){
        int32_t q=x>>i;
        if(y>0){x+=y>>i;y-=q;z+=angle[i];}
        else {x-=y>>i;y+=q;z-=angle[i];}
    }
    if(dot<0)z=1800000L-z;
    return (uint16_t)((z+500)/1000);
}

static inline void tilt_request(tilt_t *t,uint32_t ms) {
    t->zero=ZERO_BUSY;t->count=0;t->settle=ms+300UL;
    t->acc=(vec3_t){0,0,0};
}
static inline void tilt_fault(tilt_t *t) {
    t->valid=t->waiting=0;
    /* Preserve the last qualified reference and latched alarm across
       bad observations. Outputs are inhibited while data is invalid. */
    if(t->zero==ZERO_BUSY)t->zero=ZERO_REJECTED;
}
static inline void tilt_zero(tilt_t *t,vec3_t a,uint32_t ms) {
    if(t->zero!=ZERO_BUSY||(int32_t)(ms-t->settle)<0)return;
    if(!t->count)t->first=a;
    vec3_t delta={(int16_t)(a.x-t->first.x),(int16_t)(a.y-t->first.y),(int16_t)(a.z-t->first.z)};
    if(tilt_dot(delta,delta)>64){t->zero=ZERO_REJECTED;return;}
    t->acc.x+=a.x;t->acc.y+=a.y;t->acc.z+=a.z;
    if(++t->count==8){
        vec3_t r={(int16_t)(t->acc.x/8),(int16_t)(t->acc.y/8),(int16_t)(t->acc.z/8)};
        if(!gravity_ok(r)){t->zero=ZERO_REJECTED;return;}
        t->ref=r;t->zero=ZERO_SET;
        t->waiting=t->latched=0;
    }
}
static inline void tilt_trigger(tilt_t *t,uint16_t a,uint32_t ms) {
#if ALARM_MASK == 8
    if(!threshold(a,TRIP_VALUE,RESET_VALUE,ALARM_LOW,STRICT_TRIP,t->latched)){
        t->waiting=t->latched=0;
    }else if(!t->latched){
        if(!t->waiting){t->waiting=1;t->since=ms;}
#if TILT_HOLD_MS
        if((uint32_t)(ms-t->since)<TILT_HOLD_MS)return;
#endif
        t->latched=1;t->waiting=0;t->sounded=ms;
    }
#else
    (void)t;(void)a;(void)ms;
#endif
}
static inline void tilt_update(tilt_t *t,vec3_t a,uint32_t ms) {
    if(!gravity_ok(a)){tilt_fault(t);return;}
    if(t->valid&&(uint32_t)(ms-t->last)>250UL)tilt_fault(t);
    t->last=ms;t->valid=1;
    tilt_zero(t,a,ms);
    t->angle=tilt_angle(t->ref,a);
    tilt_trigger(t,t->angle,ms);
}
