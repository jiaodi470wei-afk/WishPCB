#pragma once
/* Little-endian wire and slot format. Never serialise struct padding. */
typedef struct { uint8_t data[FRAME_BYTES]; } Frame;
typedef struct {
    unsigned next,used,remaining;
    uint16_t seq;
    uint8_t triggered,faults;
} Window;
static Frame ring[FRAMES];
_Static_assert(FRAMES==PRE+POST+1&&FRAME_BYTES==8+4*CHANNELS,"frame contract mismatch");
_Static_assert(CHANNELS>0&&CHANNELS<=8&&sizeof(ring)==PAYLOAD,"bad input map");
static inline uint16_t get16(const uint8_t *p){return (uint16_t)(p[0]|(p[1]<<8));}
static inline uint32_t get32(const uint8_t *p){return get16(p)|((uint32_t)get16(p+2)<<16);}
static inline void set16(uint8_t *p,uint16_t v){p[0]=(uint8_t)v;p[1]=(uint8_t)(v>>8);}
static inline void set32(uint8_t *p,uint32_t v){set16(p,(uint16_t)v);set16(p+2,(uint16_t)(v>>16));}
static uint16_t frame_crc(const Frame *f){
    uint16_t v=0xffff;
    for(unsigned i=0;i<FRAME_BYTES;++i){
        v^=(uint16_t)f->data[i]<<8;
        for(unsigned j=0;j<8;++j)v=(uint16_t)((v<<1)^((v&0x8000)?0x1021:0));
    }
    return v;
}

/* One complete sweep or no frame. Do not reuse old measurements on a NACK
 * or a missing ready bit. No calibrated CURRENT or POWER register needed.
 * Convert shunt codes to nV for comparison against mA * mOhm * 1000.
 * Bus in uV. Both thresholds include their configured percentage. */
static int probe(unsigned i){
    uint16_t value;
    if(chips[i].fine){
        if(!chip_read(i,0xfe,&value)||value!=0x5449u)return 0;
        if(!chip_read(i,0xff,&value)||(value&0xfff0u)!=0x2260u)return 0;
    }
    uint16_t cfg=chips[i].config&0xfff8u;
    return chip_write(i,0,cfg)&&chip_read(i,0,&value)&&value==cfg;
}
static int scan(Frame *f,uint32_t stamp,uint16_t seq){
    uint8_t *p=f->data;
    set32(p,stamp);set16(p+4,seq);p[6]=p[7]=0;
    for(unsigned i=0;i<CHANNELS;++i)
        if(!chip_write(i,0,chips[i].config))return (int)i+1;
    wait_us(SETTLE_US);
    for(unsigned i=0;i<CHANNELS;++i){
        uint16_t v,diff,flags;
        if(chips[i].fine){
            if(!chip_read(i,6,&flags)||!(flags&8)||(flags&4)||!chip_read(i,2,&v)||(v&0x8000u))return (int)i+1;
        }else{
            if(!chip_read(i,2,&v)||!(v&2)||(v&1))return (int)i+1;
            v>>=3;
        }
        if(!chip_read(i,1,&diff))return (int)i+1;
        set16(p+8+4*i,diff);set16(p+10+4*i,v);
        int32_t nv=(int32_t)(int16_t)diff*(int32_t)chips[i].raw_nv;
        if((uint32_t)v*chips[i].bus_uv<chips[i].uv_limit)p[6]|=(uint8_t)(1u<<i);
        if(nv>=chips[i].oc_limit)p[7]|=(uint8_t)(1u<<i);
    }
    return 0;
}
static int append_frame(Window *w,const Frame *f,int armed){
    uint8_t trip=f->data[6]|f->data[7];
    int ready=w->used+1>PRE;
    w->faults=w->triggered?(uint8_t)(w->faults|trip):trip;
    ring[w->next]=*f;
    if(++w->next==FRAMES)w->next=0;
    if(w->used<FRAMES)++w->used;
    w->seq++;
    if(!armed)return 0;
    if(w->triggered){
        if(w->remaining)--w->remaining;
    }else if(ready&&trip){
        w->triggered=1;
        w->remaining=POST;
    }
    return w->triggered&&!w->remaining&&w->used==FRAMES;
}
