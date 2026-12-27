#pragma once
#include "events.h"

static inline uint16_t from_le(const uint8_t *b){return (uint16_t)((unsigned)b[0]|((unsigned)b[1]<<8));}
static inline void to_le(uint8_t *b,uint16_t v){b[0]=(uint8_t)v;b[1]=(uint8_t)(v>>8);}
static uint16_t scene_crc(const uint8_t *b,unsigned count){
    uint16_t crc=0xffffu;
    for(unsigned i=0;i<count;i++){
        crc^=(uint16_t)(b[i]<<8);
        for(unsigned j=0;j<8;j++)crc=(uint16_t)((crc&0x8000u)?((uint32_t)crc<<1)^0x1021u:((uint32_t)crc<<1));
    }
    return crc;
}

/* Two aligned 32-byte pages per scene. We never write the active copy.
   Ignore incompatible layouts and retry only on a new user gesture. */
static inline void pack_scene(uint8_t b[32],const Preset *data,uint8_t slot,uint16_t seq,uint16_t identity){
    b[0]='W';b[1]='B';b[2]=1;b[3]=slot;
    to_le(b+4,seq);to_le(b+6,identity);
    for(unsigned i=0;i<10;i++)to_le(b+8+i*2,data->value[i]);
    to_le(b+28,data->toggles);
    to_le(b+30,scene_crc(b,30));
}
static inline int valid_page(const uint8_t b[32],uint8_t slot,uint16_t identity){
    if(b[0]!='W'||b[1]!='B'||b[2]!=1||b[3]!=slot||from_le(b+6)!=identity||scene_crc(b,30)!=from_le(b+30))return 0;
    for(unsigned i=0;i<10;i++)if(from_le(b+8+i*2)>4095)return 0;
    return 1;
}
static inline int current_page(const uint8_t data[64],uint8_t slot,uint16_t identity){
    const int a=valid_page(data,slot,identity),b=valid_page(data+32,slot,identity);
    if(!a)return b?1:-1;
    if(!b)return 0;
    const uint16_t step=(uint16_t)(from_le(data+36)-from_le(data+4));
    return step&&step<0x8000?1:0;
}
static inline void unpack_scene(Preset *out,const uint8_t b[32]){
    for(unsigned i=0;i<10;i++)out->value[i]=from_le(b+8+i*2);
    out->toggles=from_le(b+28);
}

typedef int (*ReadPage)(uint16_t addr,uint8_t *data);
typedef int (*WritePage)(uint16_t addr,const uint8_t *data);
static inline int scene_io(Panel *p,const Features *f,unsigned index,int action,ReadPage load,WritePage save){
    if(index>=f->scenes||(action!=STORE&&action!=RESTORE))return 0;
    uint8_t both[64];
    uint16_t address=(uint16_t)(index*64u);
    if(!load(address,both)||!load(address+32,both+32))return 0;
    const int active=current_page(both,(uint8_t)index,f->identity);
    if(action==RESTORE){
        if(active<0)return 0;
        Preset temp;
        unpack_scene(&temp,both+32*active);
        play_preset(p,f,&temp);
        return 1;
    }
    const uint16_t generation=active<0?0:(uint16_t)(from_le(both+32*active+4)+1);
    if(active==0)address+=32;
    pack_scene(both,&p->target,(uint8_t)index,generation,f->identity);
    if(!save(address,both)||!load(address,both+32))return 0;
    for(unsigned i=0;i<32;i++)if(both[i]!=both[32+i])return 0;
    return 1;
}
