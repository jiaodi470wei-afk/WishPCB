/* Compile against the 16-channel generated kit. Fake only the register file
 * and the OE wire, not the actual driver or command parser. */
#ifdef NDEBUG
#undef NDEBUG
#endif
#include <stdint.h>
#include <assert.h>
#include <string.h>
#include <stdio.h>
#include "board.h"
#include "logic.h"
static uint8_t regs[256],disabled,fail_read;
static void wait_ms(uint16_t n){assert(n>=1);}
static void drive(uint8_t p,uint8_t v){assert(p==P_OE);disabled=v;}
static uint8_t transfer(uint8_t addr,const uint8_t *tx,uint8_t nt,uint8_t *rx,uint8_t nr){
    assert(addr==0x40);
    unsigned r=*tx;
    if(nr){
        if(fail_read)return 0;
        assert(nt==1 && nr+r<=256);
        memcpy(rx,regs+r,nr);
    }else{
        if(r==0xfe)assert(regs[0]&16);
        if(r==0xfa){
            assert(nt==5);
            for(int i=0;i<16;++i)memcpy(regs+6+4*i,tx+1,4);
        }else{
            assert(r+nt-1<=256);
            memcpy(regs+r,tx+1,nt-1);
        }
    }
    return 1;
}
#include "pwm.h"
static uint8_t pin_n;
static uint16_t level;
static int parse(const char *s,uint32_t t){
    int got=0;
    while(*s)got=pca_frame(*s++,t++,&pin_n,&level);
    return got;
}
int main(void){
    assert(OUT_COUNT==16 && PRE_SCALE==30);
    assert(pca_init() && disabled && !bank_fault);
    for(int i=0;i<16;i++)assert(regs[9+4*i]==0x10);
    assert(parse("@01=2048*80\n",0)==1 && pin_n==1 && level==2048);
    assert(pca_set(pin_n,level) && !disabled && regs[8]==0 && regs[9]==8);
    assert(parse("@16=4096*AB\r\n",40)==1 && pin_n==16 && level==4096);
    assert(pca_set(pin_n,level) && regs[67]==0x10 && regs[69]==0);
    assert(parse("@01=2048*81\n",60)==-1);
    assert(parse("@01=2048*80",90)==0 && parse("\n",1000)==0);
    assert(parse("P7=2\n",0)==0);
    assert(!pca_set(17,1)&&!pca_set(0,1)&&!pca_set(2,4097));
    assert(parse("@00=0000*EA\n",1200)==1 && !pin_n && !level);
    assert(pca_set(pin_n,level)&&disabled);
    for(int i=0;i<16;i++)assert(regs[9+4*i]==0x10);
    fail_read=1;
    assert(!pca_set(7,2000) && disabled && bank_fault);
    assert(!pca_init() && disabled && bank_fault);
    puts("PASS: PWM pin order, full on/off, CRC, timeout, readback and OE");
    return 0;
}
