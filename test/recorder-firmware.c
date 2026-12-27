/* Run generated firmware on a host, replacing only the transport, GPIO
 * and time sources. The same source is run in read-only and logging modes. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <setjmp.h>
#include <string.h>
#include "board.h"
#include "logic.h"
#include "conditions.h"
#define check(c) do { if(!(c)){fprintf(stderr,"line %d: %s\n",__LINE__,#c);exit(1);} } while(0)
_Static_assert(SLOT_COUNT==4096 && LOG_INTERVAL_MS==300000,"14-day storage");
_Static_assert(ADC_COUNT==4 && ADC_MAX==4095 && SAMPLE_MS==1000,"sampling");
_Static_assert(HAS_SHT4X && HAS_LIGHT && HAS_UART && HAS_BUZZER && HAS_KEY,"devices");
_Static_assert(!TEST_PWM && !ENABLE_PARAM_WRITE,"unexpected writes");
static uint8_t eeprom[65536];
static uint32_t tick,readings,sample_idx,writes;
static uint8_t running,led,buzz,active,refuse;
static char output_data[4096];
static size_t chars;
static jmp_buf done;
static void board_clock(void){}
static void uart_init(void){}
static void bus_ready(void){}
static void drive(uint8_t p,uint8_t b){
    check(p==P_BEEP||p==P_LED);
    if(p==P_LED)led=!b;
    else buzz=b;
}
static void output(uint8_t p,uint8_t b){drive(p,b);}
static void input(uint8_t p){check(p==P_KEY);}
static uint8_t sense(uint8_t p){check(p==P_KEY);return !(tick>=1690&&tick<1800);}
static int receive(void){return -1;}
static void emit(uint8_t c){
    check(chars+1<sizeof output_data);
    output_data[chars++]=(char)c;
}
static uint8_t adc_begin(void){return 1;}
static uint16_t adc_read(uint8_t channel){
    static const uint16_t codes[]={0,1024,2048,4095};
    check(channel<ADC_COUNT);
    check(channel==readings/2%ADC_COUNT);
    ++readings;
    return readings%2?1234:codes[channel];
}
static void wait_ms(uint16_t t){tick+=t;}
static uint32_t now_ms(void){
    if(running){
        ++tick;
        if(tick>1505&&tick<1680){check(buzz&&led);active|=1;}
        if(tick>2000&&tick<3000){check(!buzz&&led);active|=2;}
        if(tick>3170&&tick<3200){check(buzz&&led);active|=4;}
        if(tick>6200){check(!buzz&&!led);active|=8;}
        if(tick>7000)longjmp(done,1);
    }
    return tick;
}
static uint8_t transfer(uint8_t addr,const uint8_t *tx,uint8_t n,uint8_t *rx,uint8_t m){
    if(addr==0x50){
        if(!n&&!m)return 1;
        check(tx&&n>=2);
        uint32_t off=((uint16_t)tx[0]<<8)|tx[1];
        check((off%16u)==0&&off+16<=sizeof eeprom);
        if(n==2){check(m==16&&rx);memcpy(rx,eeprom+off,16);return 1;}
        check(ENABLE_LOG&&n==18&&m==0&&off/128==(off+15)/128);
        if(refuse)return 0;
        memcpy(eeprom+off,tx+2,16);
        ++writes;
        return 1;
    }
    if(addr==0x44){
        if(n){check(n==1&&tx[0]==0xfd&&!m);++sample_idx;return 1;}
        check(m==6&&rx);
        unsigned rh=sample_idx==1?650:sample_idx==2?651:sample_idx<6?632:600;
        unsigned h=((rh+60)*65535UL+625)/1250;
        rx[0]=0x66;rx[1]=0x66;rx[2]=crc8(rx,2);
        rx[3]=(uint8_t)(h>>8);rx[4]=(uint8_t)h;rx[5]=crc8(rx+3,2);
        if(sample_idx==5)rx[5]^=1;
        return 1;
    }
    check(addr==0x10&&tx);
    if(n==3){check(!tx[0]&&!tx[1]&&tx[2]==0x18&&!m);return 1;}
    check(n==1&&tx[0]==4&&m==2&&rx);
    uint16_t raw=sample_idx==4||sample_idx==5?800:sample_idx==6?490:360;
    store16(rx,raw);
    return 1;
}

#define main application
#include "main.c"
#undef main

static void thresholds(void){
    uint8_t causes=0,muted=0;
    sample_t v={.valid=7,.rh=650,.lx=1500};
    #define step(expected) do{causes=conditions_update(&v,causes,&muted);check(causes==(expected));}while(0)
    step(0);
    v.rh=651;step(2);
    muted=1;v.rh=601;step(2);check(muted);
    v.lx=1501;step(6);check(!muted);
    muted=1;v.valid=4;v.rh=599;step(6);check(muted);
    v.valid=7;v.rh=600;v.lx=1201;step(4);check(muted);
    v.lx=1200;step(0);check(!muted);
    v.lx=1600;step(4);
    muted=1;v.rh=720;v.lx=900;step(2);check(!muted);
    v.rh=600;step(0);
    #undef step
}
static void retention(void){
    memset(eeprom,0xff,sizeof eeprom);
    check(record_scan()&&next_seq==1&&next_slot==0);
    eeprom[14]=0;
    check(!record_scan()&&!writes);
    eeprom[14]=0xff;
#if ENABLE_LOG
    sample_t v={.valid=7,.rh=551,.lx=1754,.t=-12,.alarm=1};
    refuse=1;
    check(!record_append(&v,0)&&next_slot==0&&next_seq==1&&!writes);
    refuse=0;
    for(unsigned i=0;i<4032;i++)check(record_append(&v,300*i));
    check(record_scan()&&next_slot==4032&&next_seq==4033&&writes==4032);
    for(unsigned i=4032;i<4097;i++)check(record_append(&v,300*i));
    check(record_scan()&&next_slot==1&&next_seq==4098);
    uint8_t data[16];
    sample_t u;
    for(unsigned i=0;i<4096;i++){
        check(record_read(i,data)&&record_decode(data,&u));
        check(load32(data)==(i?i+1:4097));
        check(u.valid==7&&u.t==v.t&&u.lx==v.lx&&u.rh==v.rh&&u.alarm==1);
    }
    /* The newest slot has a torn write. Resume from its predecessor. */
    eeprom[5]^=4;
    check(!record_decode(eeprom,&u)&&record_scan()&&next_slot==0&&next_seq==4097);
    check(record_append(&v,0)&&record_scan()&&next_seq==4098);
    check(record_read(0,data)&&load32(data+4)==0);
    /* Sequence numbers wrap independently from the physical slot index. */
    memset(eeprom,0xff,sizeof eeprom);
    record_encode(eeprom,&v,UINT32_MAX,120);
    check(record_scan()&&next_seq==0&&next_slot==1);
    check(record_append(&v,420)&&record_scan()&&next_seq==1&&next_slot==2);
#endif
}
int main(void){
    thresholds();
    retention();
    memset(eeprom,0xff,sizeof eeprom);
    tick=0;writes=0;running=1;
    if(!setjmp(done))application();
    running=0;
    check(sample_idx==7&&readings==7*2*4&&active==15);
    check(writes==ENABLE_LOG);
    check(strstr(output_data,ENABLE_LOG?"LOG=ON":"LOG=READ_ONLY"));
    check(strstr(output_data,"RH=65.0")&&strstr(output_data,"RH=65.1"));
    check(strstr(output_data,"A0=0 A1=1024 A2=2048 A3=4095"));
    check(strstr(output_data,"ALARM=1 CAUSE=2 MUTE=1"));
    check(strstr(output_data,"ALARM=1 CAUSE=6 MUTE=0"));
    check(strstr(output_data,"VALID=4 ALARM=1 CAUSE=6")&&strstr(output_data,"FAULT"));
    check(strstr(output_data,"ALARM=1 CAUSE=4 MUTE=0"));
    check(strstr(output_data,"ALARM=0 CAUSE=0 MUTE=0"));
    if(ENABLE_LOG){
        dump_one('L');
        check(strstr(output_data,"SLOT=0 SEQ=1 S=0"));
    }
    FILE *capture=fopen("frames.txt","wb");
    check(capture && fwrite(output_data,1,chars,capture)==chars && !fclose(capture));
    printf("recorder: ENABLE_LOG=%u, 7 samples, 56 ADC conversions, CRC fault, dual alarm and mute OK\n",(unsigned)ENABLE_LOG);
    if(ENABLE_LOG)puts("4032 requested / 4096 retained: restart, ring overwrite, torn last record, protected data and sequence wrap OK");
    return 0;
}
