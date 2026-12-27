#pragma once
#include <stdint.h>

/* Raw 12-bit codes are supplied by the caller. The audio path is
   never on this board. Only controller messages and setpoints exist. */
enum { TOGGLE, MOMENTARY, RADIO, FIRST, PULSE };
typedef struct {
    uint8_t mode, notes, note_base, window;
    uint16_t pulse, low_mv, high_mv;
    uint8_t knobs, analog_in, analog_out, keys, contacts, lights, logic;
    uint8_t scenes, pickup, master, fade, channel, music, din, serial;
    uint16_t hold, report, identity, idle_ms;
    uint8_t independent;
} Features;

typedef struct {
    uint16_t value[10], toggles;
} Preset;

typedef struct {
    uint8_t stable, candidate;
    uint32_t since;
} Button;

typedef struct {
    Preset target;
    uint16_t last[10], physical[10], pickup, touches;
    uint16_t changed, valid_inputs, initialized, digital;
    uint8_t commanded, expired;
    uint32_t last_write;
    uint32_t toggle_edges;
    Button buttons[24];
    uint32_t pressed_at[4], indicated, triggered[12];
    uint8_t fired, scene, error;
} Panel;

static inline uint16_t delta12(uint16_t a,uint16_t b){return a>b?a-b:b-a;}
static inline uint8_t quantize(uint16_t x){return (uint8_t)(((uint32_t)x*127u+2047u)/4095u);}
static inline uint16_t expand7(uint8_t x){return (uint16_t)(((uint32_t)x*4095u+63u)/127u);}
static inline unsigned channels(const Features *f){return f->knobs+f->analog_in;}
static inline uint8_t cc_index(const Features *f,unsigned i){
    if(f->fade&&i+1==f->knobs)return 8;
    if(f->master&&i+1+f->fade==f->knobs)return 7;
    return (uint8_t)(20u+i);
}
static inline int external_channel(const Features *f,unsigned i){
    return f->din&&!(f->fade&&i+1==f->knobs);
}
static inline uint16_t low_mask(unsigned n){return (uint16_t)((1u<<n)-1u);}
static inline uint32_t state_bits(const Features *f,const Panel *p){
    /* Keys precede live contacts. Contact bits cannot be overwritten by
       a preset, a PC command or a MIDI echo. */
    if(f->window){
        uint32_t status=0;
        for(unsigned i=0;i<f->analog_in;i++){
            const unsigned j=f->knobs+i;
            const uint32_t mv=(p->physical[j]*3300u+2047u)/4095u;
            if((p->valid_inputs&(1u<<j))&&mv>=f->low_mv&&mv<=f->high_mv)status|=1u<<i;
        }
        return status;
    }
    const uint32_t mask=(uint32_t)low_mask(f->contacts)<<f->keys;
    return (p->target.toggles&~mask)|(((uint32_t)p->touches<<f->keys)&mask);
}
/* Keep PC-driven digital outputs separate from the read-only contact
   bits and from scene recall. Only a valid set command starts a lease. */
static inline uint32_t output_bits(const Features *f,const Panel *p){
    return (f->independent?p->digital:state_bits(f,p))&low_mask(f->logic);
}
static inline int expire_commands(Panel *p,const Features *f,uint32_t now){
    if(!f->idle_ms||!p->commanded||(uint32_t)(now-p->last_write)<f->idle_ms)return 0;
    p->commanded=0;
    p->expired=1;
    p->digital=0;
    p->target.toggles=0;
    for(unsigned i=0;i<f->analog_out;i++)p->target.value[i]=0;
    return 1;
}
static inline int button_update(Button *b,uint8_t current,uint32_t now){
    if(b->candidate!=current){b->candidate=current;b->since=now;}
    if(current==b->stable||(uint32_t)(now-b->since)<18u)return 0;
    b->stable=current;
    return current?1:-1;
}
static inline void arm_value(Panel *p,const Features *f,unsigned i,uint16_t v){
    if(i>=10||v>4095u)return;
    p->target.value[i]=v;
    if(i<f->knobs&&f->pickup&&delta12(v,p->physical[i])>22u)p->pickup|=(uint16_t)(1u<<i);
    else p->pickup&=(uint16_t)~(1u<<i);
}
static inline void play_preset(Panel *p,const Features *f,const Preset *data){
    for(unsigned i=0;i<10;i++)arm_value(p,f,i,data->value[i]);
    p->target.toggles=data->toggles;
    p->changed|=low_mask(f->knobs);
    p->toggle_edges|=low_mask(f->keys);
}
static inline void sample(Panel *p,const Features *f,unsigned i,uint16_t raw,int first){
    if(i>=channels(f)||raw>4095u)return;
    const uint16_t bit=(uint16_t)(1u<<i);
    const uint16_t old=p->physical[i];
    first|=!(p->initialized&bit);
    p->initialized|=bit;
    p->valid_inputs|=bit;
    /* Single-pole digital filtering after the per-channel analogue RC. */
    const uint16_t v=first?raw:(uint16_t)((3u*old+raw+2u)/4u);
    p->physical[i]=v;
    if(first){
        p->last[i]=v;
        if(i<f->knobs||(!f->serial&&!f->music&&i<f->analog_out))p->target.value[i]=v;
        return; /* keep instruments silent on boot */
    }
    const uint16_t goal=p->target.value[i];
    if(p->pickup&bit){
        if(delta12(goal,v)>22u&&(old<goal)==(v<goal))return;
        p->pickup&=(uint16_t)~bit;
        p->last[i]=v;
        return; /* keep the stored value at the crossing, no step or echo */
    }
    if(v==p->last[i])return;
    if(delta12(v,p->last[i])<12u&&v>2&&v<4093)return;
    if(quantize(v)!=quantize(p->last[i]))p->changed|=bit;
    p->last[i]=v;
    if(i<f->knobs||(!f->serial&&!f->music&&i<f->analog_out))p->target.value[i]=v;
}
static inline void press(Panel *p,const Features *f,unsigned i,int edge,uint32_t now){
    if(!edge)return;
    const uint32_t before=state_bits(f,p);
    if(i<f->keys){
        const uint16_t bit=(uint16_t)(1u<<i);
        uint16_t keys=p->target.toggles;
        if(f->mode==MOMENTARY)keys=edge>0?(keys|bit):(keys&~bit);
        else if(edge>0){
            if(f->mode==PULSE){keys|=bit;p->triggered[i]=now;}
            else if(f->mode==RADIO||(f->mode==FIRST&&!(keys&low_mask(f->keys))))
                keys=(uint16_t)((keys&~low_mask(f->keys))|bit);
            else if(f->mode==TOGGLE)keys^=bit;
        }
        p->target.toggles=keys;
    }else if(i<f->keys+f->contacts){
        const uint16_t bit=(uint16_t)(1u<<(i-f->keys));
        if(edge>0)p->touches|=bit;
        else p->touches&=(uint16_t)~bit;
    }
    p->toggle_edges|=before^state_bits(f,p);
}

static inline void expire_pulses(Panel *p,const Features *f,uint32_t now){
    if(f->mode!=PULSE)return;
    for(unsigned i=0;i<f->keys;i++){
        const uint16_t bit=(uint16_t)(1u<<i);
        if((p->target.toggles&bit)&&(uint32_t)(now-p->triggered[i])>=f->pulse){
            p->target.toggles&=(uint16_t)~bit;
            p->toggle_edges|=bit;
        }
    }
}

enum { IDLE=0, RESTORE=1, STORE=2 };
static inline int gesture(Panel *p,const Features *f,unsigned i,int edge,uint8_t down,uint32_t now){
    const uint8_t bit=(uint8_t)(1u<<i);
    if(edge>0){p->pressed_at[i]=now;p->fired&=(uint8_t)~bit;}
    if((down||edge<0)&&!(p->fired&bit)&&(uint32_t)(now-p->pressed_at[i])>=f->hold){
        p->fired|=bit;
        return STORE;
    }
    return edge<0&&!(p->fired&bit)?RESTORE:IDLE;
}
