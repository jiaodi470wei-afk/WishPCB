#pragma once
/* ADXL343 and ADXL345 wired for 7-bit address 0x53. The ID confirms
   the family. It cannot identify which of these two parts is fitted. */
#define TILT_ADDR 0x53
static inline uint8_t tilt_register(uint8_t reg,uint8_t expected) {
    uint8_t v;
    return transfer(TILT_ADDR,&reg,1,&v,1)&&v==expected;
}
static inline uint8_t tilt_write(uint8_t reg,uint8_t value) {
    uint8_t pair[]={reg,value};
    return transfer(TILT_ADDR,pair,2,0,0)&&tilt_register(reg,value);
}
static inline uint8_t tilt_start(void) {
    return tilt_register(0,0xE5)&&tilt_write(0x2D,0)&& /* standby */
        tilt_write(0x38,0)&&tilt_write(0x2E,0)&& /* bypass FIFO, poll only */
        tilt_write(0x31,8)&&tilt_write(0x2C,8)&& /* full resolution, 25 Hz */
        tilt_write(0x2D,8); /* measurement */
}
static inline uint8_t tilt_read(vec3_t *v) {
    uint8_t status=0x30,reg=0x32,r,b[6];
    if(!transfer(TILT_ADDR,&status,1,&r,1)||!(r&0x80))return 0;
    /* Read all axes atomically. Reading the data registers clears DATA_READY. */
    if(!transfer(TILT_ADDR,&reg,1,b,6))return 0;
    v->x=(int16_t)load16(b);v->y=(int16_t)load16(b+2);v->z=(int16_t)load16(b+4);
    return 1;
}
static inline void tilt_attach(sample_t *s,const tilt_t *t) {
    s->valid=(uint8_t)((s->valid&~TILT_OK)|(t->valid?TILT_OK:0));
#if ALARM_MASK == 8
    s->alarm=t->valid&&t->latched;
#endif
}
static inline void tilt_service(tilt_t *t,sample_t *s,uint32_t ms) {
    static uint8_t online,started;
    static uint32_t due;
    if(started&&(int32_t)(ms-due)<0)return;
    started=1;
    due=ms+100UL;
    if(!online){
        online=tilt_start();
        if(online){wait_ms(60);due=now_ms()+100UL;}
    }
    vec3_t a;
    if(online&&tilt_read(&a))tilt_update(t,a,now_ms());
    else {tilt_fault(t);online=0;}
    tilt_attach(s,t);
}
