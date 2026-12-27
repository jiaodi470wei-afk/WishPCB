/* Host test with the generated board.h for the greenhouse example. */
#ifdef NDEBUG
#undef NDEBUG
#endif
#include <assert.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#define ENABLE_LOG 1
#include "board.h"
#include "logic.h"
static uint8_t memory[32768];
static uint8_t fail_write;
static uint8_t transfer(uint8_t dev,const uint8_t *tx,uint8_t n,uint8_t *rx,uint8_t nr) {
    assert(dev==0x50);
    if(!n)return 1;
    unsigned addr=tx[0]*256U+tx[1];
    assert(addr+16<=sizeof memory && addr%16==0);
    if(nr) {
        assert(nr==16 && n==2);
        memcpy(rx,memory+addr,16);
    }else{
        assert(n==18);
        memcpy(memory+addr,tx+2,16);
        if(fail_write) memory[addr+4]^=1;
    }
    return 1;
}
static void wait_ms(uint16_t ms) { (void)ms; }
#include "records.h"

int main(int argc,char **argv) {
    assert(crc8((uint8_t[]){0xbe,0xef},2)==0x92);
    uint8_t sht[6]={0x66,0x66,0,0x80,0,0};
    sample_t reading={0};
    sht[2]=crc8(sht,2);sht[5]=crc8(sht+3,2);
    assert(decode_sht4x(sht,&reading)&&reading.t==250&&reading.rh==565&&reading.valid==3);
    for(unsigned i=0;i<6;i++){
        sht[i]^=1;reading.valid=0;
        assert(!decode_sht4x(sht,&reading)&&!reading.valid);
        sht[i]^=1;
    }
    for(unsigned i=0;i<2;i++){
        memset(sht,i?0xff:0,6);sht[2]=sht[5]=crc8(sht,2);
        reading.valid=0;
        assert(!decode_sht4x(sht,&reading)&&!reading.valid);
        sht[0]=sht[1]=0x66;sht[2]=crc8(sht,2);
        assert(decode_sht4x(sht,&reading)&&reading.rh==(i?1000:0)&&reading.t==250);
    }
    assert(SLOT_COUNT==2048 && LOG_INTERVAL_MS==300000);
    assert(threshold(999,1000,1500,1,1,0));
    assert(!threshold(1000,1000,1500,1,1,0));
    assert(threshold(1000,1000,1500,1,0,0));
    assert(threshold(1499,1000,1500,1,1,1));
    assert(!threshold(1500,1000,1500,1,1,1));
    sample_t v={0},q={0};
    uint8_t sensor[7]={0x18,0x80,0,0x06,0,0,0};
    sensor[6]=crc8(sensor,6);
    assert(decode_dht(sensor,&v) && v.rh==500 && v.t==250 && v.valid==3);
    sensor[2]^=0x4;
    assert(!decode_dht(sensor,&v));
    assert(tmp75_tenths(0xFF,0x80)==-5 && tmp75_tenths(0x19,0x80)==255);
    assert(lux_tenths(0)==0 && lux_tenths(5581)>16565 && lux_tenths(5581)<16595);
    for(uint32_t i=1;i<65536;i++)assert(lux_tenths(i)>=lux_tenths(i-1));
    v.valid=7;v.rh=850;v.lx=392;
    assert(!alarm_value(&v,0));
    v.rh=851;assert(alarm_value(&v,0));
    v.rh=701;assert(alarm_value(&v,1));
    v.rh=700;assert(alarm_value(&v,1));
    v.rh=699;assert(!alarm_value(&v,1));
    v.valid=5;v.rh=920;assert(!alarm_value(&v,1));
    v.valid=7;v.alarm=alarm_value(&v,0);v.t=-123;
    memset(memory,0xff,sizeof memory);
    assert(record_scan() && next_slot==0 && next_seq==1);
    for(unsigned i=0;i<2050;i++)assert(record_append(&v,i*300UL));
    assert(record_scan() && next_slot==2 && next_seq==2051);
    assert(record_decode(memory+16,&q) && q.alarm==1 && q.t==-123 && q.lx==392 && q.rh==920);
    if(argc==2){
        FILE *fp=fopen(argv[1],"wb"); assert(fp);
        assert(fwrite(memory,1,sizeof memory,fp)==sizeof memory);
        fclose(fp);
    }
    fail_write=1;
    assert(!record_append(&v,600) && next_seq==2051);
    assert(record_scan() && next_slot==2 && next_seq==2051);
    memset(memory,0,sizeof memory);
    assert(!record_scan());
    puts("PASS: CRC, sensor conversion, thresholds, full ring, restart, torn write");
    return 0;
}
