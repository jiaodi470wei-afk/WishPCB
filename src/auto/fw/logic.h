#pragma once
#include <stdint.h>
/* Use tenths throughout. The host tests compile these same conversions. */
typedef struct {
    int16_t t;
    uint16_t rh, lx;
    uint8_t valid, alarm;
} sample_t;
enum { TEMP_OK=1, RH_OK=2, LUX_OK=4 };
static inline uint8_t crc8(const uint8_t *p,uint8_t len) {
    uint8_t c=0xff;
    while(len--) {
        c^=*p++;
        for(uint8_t i=0;i<8;++i)c=(uint8_t)((c<<1)^((c & 128)?0x31:0));
    }
    return c;
}
static inline uint8_t decode_dht(const uint8_t *b,sample_t *v) {
    if((b[0] & 0x88)!=8 || crc8(b,6)!=b[6])return 0;
    uint32_t rh=((uint32_t)b[1]<<12)|((uint32_t)b[2]<<4)|(b[3]>>4);
    uint32_t t=((uint32_t)(b[3] & 15)<<16)|((uint32_t)b[4]<<8)|b[5];
    v->rh=(uint16_t)((rh*1000UL+524288UL)>>20);
    v->t=(int16_t)((t*2000UL+524288UL)>>20)-500;
    v->valid|=TEMP_OK|RH_OK;
    return 1;
}
static inline uint8_t decode_sht4x(const uint8_t *b,sample_t *v) {
    /* SHT4x, DS sections 4.4-4.6. Each big endian word has its own CRC. */
    if(crc8(b,2)!=b[2] || crc8(b+3,2)!=b[5])return 0;
    uint32_t raw_t=((uint32_t)b[0]<<8)|b[1];
    uint32_t raw_h=((uint32_t)b[3]<<8)|b[4];
    int16_t rh=(int16_t)((raw_h*1250UL+32767UL)/65535UL)-60;
    /* Encoded -45..130 C extends beyond the specified -40..125 C range. */
    if(raw_t*175UL<5UL*65535UL||raw_t*175UL>170UL*65535UL)return 0;
    v->t=(int16_t)((raw_t*1750UL+32767UL)/65535UL)-450;
    v->rh=(uint16_t)(rh<0?0:rh>1000?1000:rh);
    v->valid|=TEMP_OK|RH_OK;
    return 1;
}
static inline int16_t tmp75_tenths(uint8_t msb,uint8_t lsb) {
    int16_t t=(int16_t)(((uint16_t)msb<<8)|lsb);
    return (int16_t)(((int32_t)t*10+(t<0?-128:128))/256);
}
#if HAS_LIGHT
/* VEML7700-TR, gain 1/4, 100 ms. Vishay AN 84323, 2025 revision.
   Interpolate the correction instead of linking floating point arithmetic.
   Above the calibrated table the reading is clipped and reported as such. */
static inline uint16_t lux_tenths(uint16_t raw) {
    uint32_t value=((uint32_t)raw*2688UL+500)/1000;
    uint16_t index=value/1000;
    if(index>=LUX_STEPS)return LUX_LIMIT;
    uint16_t a=LUX_POINT(index),b=LUX_POINT(index+1);
    return (uint16_t)(a+((uint32_t)(b-a)*(value%1000)+500)/1000);
}
#endif
static inline uint8_t threshold(int32_t value,int32_t trigger,int32_t release,
                                uint8_t low,uint8_t strict,uint8_t previous) {
    if(previous)return low?value<release:value>release;
    return low?(strict?value<trigger:value<=trigger):(strict?value>trigger:value>=trigger);
}
static inline uint8_t alarm_value(const sample_t *v,uint8_t previous) {
#if ALARM_MASK
    if(!(v->valid & ALARM_MASK))return 0;
    int32_t value;
    switch(ALARM_MASK) {
        case TEMP_OK: value=v->t;break;
        case RH_OK: value=v->rh;break;
        default: value=v->lx;break;
    }
    return threshold(value,TRIP_VALUE,RESET_VALUE,ALARM_LOW,STRICT_TRIP,previous);
#else
    (void)v; (void)previous; return 0;
#endif
}

static inline void store16(uint8_t *p,uint16_t v) { p[0]=(uint8_t)v; p[1]=(uint8_t)(v>>8); }
static inline uint16_t load16(const uint8_t *p) { return (uint16_t)p[0]|((uint16_t)p[1]<<8); }
static inline void store32(uint8_t *p,uint32_t v) { store16(p,(uint16_t)v);store16(p+2,(uint16_t)(v>>16)); }
static inline uint32_t load32(const uint8_t *p) { return (uint32_t)load16(p)|((uint32_t)load16(p+2)<<16); }
static inline void record_encode(uint8_t *p,const sample_t *v,uint32_t seq,uint32_t seconds) {
    store32(p,seq);
    store32(p+4,seconds);
    store16(p+8,(uint16_t)v->t);
    store16(p+10,v->rh);
    store16(p+12,v->lx);
    p[14]=(uint8_t)(0xA0|(v->valid&7)|(v->alarm?8:0));
    p[15]=crc8(p,15);
}
static inline uint8_t record_decode(const uint8_t *p,sample_t *v) {
    if((p[14]&0xF0)!=0xA0||p[15]!=crc8(p,15))return 0;
    v->t=(int16_t)load16(p+8);
    v->rh=load16(p+10);
    v->lx=load16(p+12);
    v->valid=p[14]&7;
    v->alarm=!!(p[14]&8);
    return 1;
}
