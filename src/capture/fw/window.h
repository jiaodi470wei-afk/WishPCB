#pragma once
#include <stdint.h>

// All coordinates in this file are sample numbers. The trigger sample
// itself is additional to BOTH requested time spans.
typedef struct { uint8_t mask, value, edge; } Trigger;
typedef struct {
    uint32_t cursor, first, end;
    uint8_t ready;
} Window;
enum { PENDING, MATCHED, TIMED_OUT, OVERWRITE, CANCELLED, DMA_FAULT, SAMPLER_STOPPED };

static inline uint8_t valid_trigger(Trigger t,uint8_t legal){
    return !(t.mask & ~legal) && !(t.value & ~t.mask) &&
        (!t.edge || (t.edge==t.mask && !(t.edge & (t.edge-1))));
}

static inline uint8_t decode_trigger(const char *line,unsigned n,uint8_t legal,Trigger *out){
    if(n!=7 || line[0]!='A')return 0;
    uint32_t v=0;
    for(unsigned i=1;i<n;i++){
        unsigned c=(uint8_t)line[i];
        if(c>='0'&&c<='9')c-='0';
        else if(c>='A'&&c<='F')c-='A'-10;
        else return 0;
        v=(v<<4)|c;
    }
    Trigger t={(uint8_t)(v>>16),(uint8_t)(v>>8),(uint8_t)v};
    if(!valid_trigger(t,legal))return 0;
    *out=t;
    return 1;
}

// Keep the inner loop bounded and branch-light. Edge searches first skip
// the target level if it was already present at the end of the pre-trigger
// interval. A stationary high at power-up is not a rising edge.
static inline uint32_t search_block(Window *w,Trigger t,const volatile uint8_t *p,uint32_t n){
    uint32_t j=0;
    const uint8_t mask=t.mask, level=t.value;
    if(t.edge && !w->ready){
        while(j<n && (p[j]&mask)==level)++j;
        if(j==n)return n;
        w->ready=1;
        ++j;
    }
    while(j<n && (p[j]&mask)!=level)++j;
    return j;
}

// total = number of *completed* DMA writes since the arm command. The
// caller independently rejects gaps longer than an entire ring period.
static inline int advance_window(Window *w,Trigger t,const volatile uint8_t *ring,
        uint32_t size,uint32_t total,uint32_t pre,uint32_t post,uint32_t timeout_points){
    const uint32_t deadline=pre+timeout_points;
    if(!w->end){
        if(total<=pre)return PENDING;
        if(!w->cursor){
            if(total>size)return OVERWRITE;
            w->cursor=pre;
            if(t.edge && pre)w->ready=(ring[pre-1]&t.mask)!=t.value;
        }
        if(total-w->cursor>size-pre)return OVERWRITE;
        const uint32_t limit=total<deadline?total:deadline;
        while(w->cursor<limit){
            const uint32_t pos=w->cursor%size;
            uint32_t span=limit-w->cursor;
            if(span>size-pos)span=size-pos;
            const uint32_t found=search_block(w,t,ring+pos,span);
            w->cursor+=found;
            if(found<span){
                w->first=w->cursor-pre;
                w->end=w->cursor+1+post;
                break;
            }
        }
        if(!w->end)return total>=deadline?TIMED_OUT:PENDING;
    }
    if(total-w->first>size)return OVERWRITE;
    return total>=w->end?MATCHED:PENDING;
}

static inline uint32_t crc_byte(uint32_t c,uint8_t x){
    c^=x;
    for(unsigned j=0;j<8;j++)c=(c>>1)^((0u-(c&1u))&0xedb88320u);
    return c;
}
