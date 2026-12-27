#pragma once
/* Shared, short, single-master bus. All high levels are releases. */
static uint8_t clock_high(void) {
    bus_set(P_SCL,1);
    uint16_t timeout=500;
    while(!sense(P_SCL) && --timeout) wait_us(2);
    wait_us(5);
    return timeout!=0;
}
static void bus_stop(void) {
    bus_set(P_SCL,0);
    bus_set(P_SDA,0);
    wait_us(5);
    clock_high();
    bus_set(P_SDA,1);
    wait_us(6);
}
static void bus_ready(void) {
    bus_pin(P_SDA);
    bus_pin(P_SCL);
    for(uint8_t i=0;i<9 && !sense(P_SDA);++i) {
        bus_set(P_SCL,0);
        wait_us(5);
        if(!clock_high()) break;
    }
    bus_stop();
}
static uint8_t put_byte(uint8_t b) {
    for(uint8_t mask=128;mask;mask>>=1) {
        bus_set(P_SDA,b & mask);
        wait_us(5);
        if(!clock_high())return 0;
        bus_set(P_SCL,0);
    }
    bus_set(P_SDA,1);
    wait_us(5);
    if(!clock_high())return 0;
    uint8_t ack=!sense(P_SDA);
    bus_set(P_SCL,0);
    return ack;
}
static uint8_t start_byte(uint8_t b) {
    bus_set(P_SDA,1);
    wait_us(5);
    if(!clock_high()||!sense(P_SDA))return 0;
    bus_set(P_SDA,0);
    wait_us(5);
    bus_set(P_SCL,0);
    return put_byte(b);
}
static uint8_t get_byte(uint8_t *b,uint8_t last) {
    bus_set(P_SDA,1);
    uint8_t v=0;
    for(uint8_t i=0;i<8;++i) {
        wait_us(5);
        if(!clock_high())return 0;
        v=(uint8_t)((v<<1)|sense(P_SDA));
        bus_set(P_SCL,0);
    }
    bus_set(P_SDA,last);
    wait_us(5);
    if(!clock_high())return 0;
    bus_set(P_SCL,0);
    bus_set(P_SDA,1);
    *b=v;
    return 1;
}
static inline uint8_t transfer(uint8_t address,const uint8_t *tx,uint8_t nw,uint8_t *rx,uint8_t nr) {
    uint8_t ok=1;
    if(nw||!nr) {
        ok=start_byte((uint8_t)(address<<1));
        for(uint8_t i=0;ok && i<nw;++i) ok=put_byte(tx[i]);
    }
    if(ok && nr) {
        ok=start_byte((uint8_t)((address<<1)|1));
        for(uint8_t i=0;ok && i<nr;++i)ok=get_byte(rx+i,i+1==nr);
    }
    bus_stop();
    return ok;
}
