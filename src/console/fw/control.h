#pragma once
#include "events.h"

typedef struct {uint8_t status, parameter, pending;} Midi;

static inline uint8_t channel_cc(const Features *f,unsigned i){
    return i<f->keys?(uint8_t)(80u+i):(uint8_t)(102u+i-f->keys);
}
static inline int set_control(Panel *p,const Features *f,unsigned id,uint8_t data){
    for(unsigned i=0;i<f->knobs||i<f->analog_out;i++){
        if(id!=cc_index(f,i))continue;
        /* A DAW often echoes a quantized copy of our message. Do not
           turn that echo into a new pickup request or a MIDI loop. */
        if(i>=f->knobs||quantize(p->target.value[i])!=data)arm_value(p,f,i,expand7(data));
        p->changed&=(uint16_t)~(1u<<i);
        return 1;
    }
    const unsigned n= id>=80 ? id-80u : 255u;
    if(f->window||(n<f->keys&&f->mode!=TOGGLE))return 0;
    if(n>=12u||(n>=f->keys&&n>=f->lights&&n>=f->logic))return 0;
    if(n>=f->keys&&n<f->keys+f->contacts)return 0;
    const uint16_t bit=(uint16_t)(1u<<n);
    if(data>=64)p->target.toggles|=bit;
    else p->target.toggles&=(uint16_t)~bit;
    p->toggle_edges&=~(1u<<n);
    return 1;
}
static inline int midi_read(Midi *m,Panel *p,const Features *f,uint8_t b){
    if(b>=0xf8u)return 0; /* Real-time bytes can occur inside a message. */
    if(b&128u){
        m->status=b<0xf0u?b:0;
        m->pending=0;
        return 0;
    }
    if(m->status!=(0xb0u|(f->channel-1u)))return 0;
    if(!m->pending){m->parameter=b;m->pending=1;return 0;}
    m->pending=0;
    return set_control(p,f,m->parameter,b);
}

/* One bounded ASCII command per line. No sign, no overflow, no
   setpoint change on incomplete, out-of-range or malformed data. */
typedef struct {char bytes[32];uint8_t used,drop;} Line;
enum { PENDING=0, UPDATED=1, QUERY=2, INVALID=3, KEEP=4 };
static inline int numeric(const char **src,unsigned *v){
    const char *c=*src;
    if(*c<'0'||*c>'9')return 0;
    unsigned x=0;
    do{
        x=x*10u+(unsigned)(*c-'0');
        if(x>4095u)return 0;
        ++c;
    }while(*c>='0'&&*c<='9');
    *v=x;*src=c;
    return 1;
}
static inline int command(const char *c,Panel *p,const Features *f){
    if(*c=='?'&&c[1]==0)return QUERY;
    if(*c=='K'&&c[1]==0)return f->idle_ms&&p->commanded?KEEP:INVALID;
    const char type=*c++;
    unsigned n,v;
    if((type!='A'&&type!='D')||*c++!=' '||!numeric(&c,&n)||!n||*c++!=' '||!numeric(&c,&v)||*c)return INVALID;
    --n;
    if(type=='A'){
        if(n>=f->knobs&&n>=f->analog_out)return INVALID;
        arm_value(p,f,n,(uint16_t)v);
    }else if(f->independent){
        if(v>1u||n>=f->logic)return INVALID;
        if(v)p->digital|=(uint16_t)(1u<<n);
        else p->digital&=(uint16_t)~(1u<<n);
    }else{
        if(f->window||(n<f->keys&&f->mode!=TOGGLE))return INVALID;
        if(v>1u||(n>=f->logic&&n>=f->keys&&n>=f->lights)||(n>=f->keys&&n<f->keys+f->contacts))return INVALID;
        if(v)p->target.toggles|=(uint16_t)(1u<<n);
        else p->target.toggles&=(uint16_t)~(1u<<n);
    }
    return UPDATED;
}
static inline void track_command(int result,Panel *p,const Features *f,uint32_t now){
    if(f->idle_ms&&(result==UPDATED||(result==KEEP&&p->commanded))){
        p->commanded=1;
        p->expired=0;
        p->last_write=now;
    }
}
static inline int serial_read(Line *line,Panel *p,const Features *f,uint8_t b){
    if(b=='\r'||b=='\n'){
        if(!line->used&&!line->drop)return PENDING;
        line->bytes[line->used]=0;
        int response=line->drop?INVALID:command(line->bytes,p,f);
        line->drop=0;line->used=0;
        return response;
    }
    if(b<32||b>=127||line->used>=sizeof(line->bytes)-1u)line->drop=1;
    else line->bytes[line->used++]=(char)b;
    return PENDING;
}
