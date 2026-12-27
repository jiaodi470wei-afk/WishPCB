#pragma once
#include "motion.h"

enum { RX_BYTES=16, TX_BYTES=28 };
typedef struct {uint8_t data[RX_BYTES],index;uint32_t last_byte;} Decoder;
static inline uint16_t crc16(const uint8_t *p,unsigned size){
    uint16_t c=0xffff;
    while(size--){
        c^=(uint16_t)*p++<<8;
        for(int i=0;i<8;i++)c=(uint16_t)((c&0x8000)?(c<<1)^0x1021:c<<1);
    }
    return c;
}
static inline uint16_t read16(const uint8_t *p){return p[0]|((uint16_t)p[1]<<8);}
static inline int signed16(const uint8_t *p){
    int32_t v=read16(p);
    return v>=32768?v-65536:v;
}
static inline void write16(uint8_t *p,uint16_t u){p[0]=(uint8_t)u;p[1]=(uint8_t)(u>>8);}
static inline void partial_frame(Decoder *rx,Motion *m,uint32_t now){
    if(rx->index && (uint32_t)(now-rx->last_byte)>=15){
        rx->index=0;
        disable_drive(m,BAD_FRAME);
    }
}
static inline void receive_byte(Decoder *rx,Motion *m,uint32_t now,uint8_t c){
    if(!ENABLE_DRIVE)return;
    partial_frame(rx,m,now);
    if((rx->index==0 && c!=0xa5) || (rx->index==1 && c!=0x5a)){
        rx->index=0;
        if(m->state!=OFF)disable_drive(m,BAD_FRAME);
        if(c!=0xa5)return;
    }
    rx->data[rx->index++]=c;
    rx->last_byte=now;
    if(rx->index!=RX_BYTES)return;
    rx->index=0;
    const uint8_t *p=rx->data;
    if(read16(p+14)!=crc16(p,14) || p[3]!=AXES || read16(p+10)!=(CONFIG_ID&65535u) || read16(p+12)!=(CONFIG_ID>>16)){disable_drive(m,BAD_FRAME);return;}
    motion_command(m,now,p[2],read16(p+4),signed16(p+6),signed16(p+8));
}

/* Status values use the physical channel order on J11, J12 and J15, J16.
 * Telemetry is independent of command reception, even on the monitor build. */
static inline void status_frame(const Motion *m,uint8_t *p,uint8_t key,uint8_t gate,uint8_t fault_n){
    p[0]=0x5a;p[1]=0xa5;p[2]=0x21;p[3]=AXES;
    write16(p+4,m->sequence);
    p[6]=m->state;p[7]=m->trip;
    p[8]=(ENABLE_DRIVE?1:0)|(key?2:0)|(gate?4:0)|(fault_n?8:0)|(m->ready?16:0);
    p[9]=0;
    for(unsigned i=0;i<2;i++){
        write16(p+10+2*i,(uint16_t)m->axis[i].rpm10);
        write16(p+14+2*i,(uint16_t)m->axis[i].duty);
        write16(p+18+2*i,m->axis[i].previous);
    }
    write16(p+22,(uint16_t)CONFIG_ID);write16(p+24,CONFIG_ID>>16);
    write16(p+26,crc16(p,26));
}
