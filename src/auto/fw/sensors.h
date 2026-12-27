#pragma once
#if HAS_DHT20
static uint8_t dht_online(void) {
    uint8_t b=0;
    return transfer(0x38,0,0,&b,1) && (b & 0x98)==0x18;
}
static void sample_dht(sample_t *v) {
    uint8_t tx[]={0xAC,0x33,0}, rx[7];
    if(!dht_online())return;
    wait_ms(12);
    if(!transfer(0x38,tx,3,0,0))return;
    wait_ms(85);
    for(uint8_t attempts=0;attempts<4;attempts++) {
        if(!transfer(0x38,0,0,rx,7))return;
        if(!(rx[0]&128)) { decode_dht(rx,v);return; }
        wait_ms(10);
    }
}
#endif
#if HAS_SHT4X
static void sample_sht(sample_t *v) {
    uint8_t start=0xFD,b[6];
    if(!transfer(0x44,&start,1,0,0))return;
    wait_ms(10); /* maximum high-precision conversion time 8.3 ms */
    if(transfer(0x44,0,0,b,6))decode_sht4x(b,v);
}
#endif
#if HAS_TMP75
static void sample_tmp(sample_t *v) {
    uint8_t r=0,b[2];
    v->valid &= (uint8_t)~TEMP_OK;
    if(!transfer(0x48,&r,1,b,2))return;
    v->t=tmp75_tenths(b[0],b[1]);
    v->valid|=TEMP_OK;
}
#endif
#if HAS_LIGHT
static uint8_t light_started;
static void sample_light(sample_t *v) {
    if(!light_started) {
        /* ALS_CONF_0 = 0x1800 (gain 1/4, 100ms, on). LSB first. */
        uint8_t start[]={0,0,0x18};
        if(!transfer(0x10,start,3,0,0))return;
        light_started=1;
        wait_ms(220);
    }
    uint8_t reg=4,b[2];
    if(!transfer(0x10,&reg,1,b,2)) { light_started=0;return; }
    v->lx=lux_tenths(load16(b));
    v->valid|=LUX_OK;
}
#endif
static void measure(sample_t *v) {
    v->valid=0;
    v->t=0;v->rh=0;v->lx=0;
#if HAS_DHT20
    sample_dht(v);
#elif HAS_SHT4X
    sample_sht(v);
#endif
#if HAS_TMP75
    sample_tmp(v);
#endif
#if HAS_LIGHT
    sample_light(v);
#endif
    v->alarm=alarm_value(v,v->alarm);
}
