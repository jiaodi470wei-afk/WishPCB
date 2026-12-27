/* Run the generated firmware on a virtual clock. Only the GPIO, time,
   UART and I2C transports are replaced. Device math and main loop are real. */
#include <stdint.h>
#include <stdio.h>
#include <setjmp.h>
#include <stdlib.h>
#define assert(c) do { if(!(c)){fprintf(stderr,"line %d: %s\n",__LINE__,#c);exit(1);} } while(0)
#include <string.h>
#include <math.h>
#include "board.h"
#include "logic.h"
#include "tilt.h"

static uint32_t tick,first_sound;
static uint8_t regs[256],online=1,stale,refuse,full_run,led,buzz;
static char serial[2048];
static unsigned chars;
static jmp_buf done;
static vec3_t raw;
static void board_clock(void){}
static void bus_ready(void){}
static void uart_init(void){}
static void input(uint8_t pin){assert(pin==P_KEY);}
static void drive(uint8_t pin,uint8_t level){
    assert(pin==P_LED||pin==P_BEEP);
    if(pin==P_LED)led=!level;
    else{
        buzz=level;
        if(level&&!first_sound)first_sound=tick;
    }
}
static void output(uint8_t pin,uint8_t level){drive(pin,level);}
static void emit(uint8_t c){assert(chars+1<sizeof serial);serial[chars++]=(char)c;}
static uint8_t sense(uint8_t p){assert(p==P_KEY);return !(tick>=4100&&tick<4250);}
static void wait_ms(uint16_t t){tick+=t;}
static uint32_t now_ms(void){
    if(full_run){
        tick++;
        if(tick<1000)raw=(vec3_t){0,0,256};
        else if(tick<7300)raw=(vec3_t){128,0,222};
        else raw=(vec3_t){0,0,256};
        online=!(tick>=5600&&tick<6500);
        if(tick>=3400&&tick<3900)assert(led);
        if(tick>=5450&&tick<5600)assert(!led&&!buzz);
        if(tick>=5800&&tick<6400)assert(!buzz);
        if(tick>10350)longjmp(done,1);
    }
    return tick;
}
static uint8_t transfer(uint8_t addr,const uint8_t *tx,uint8_t nw,uint8_t *rx,uint8_t nr){
    assert(addr==0x53&&tx);
    if(!online)return 0;
    uint8_t r=tx[0];
    if(nw==2){
        assert(!rx&&!nr);
        if(!refuse)regs[r]=tx[1];
    }else{
        assert(nw==1&&rx);
        if(r==0x30){
            assert(nr==1);rx[0]=stale?0:128;
        }else if(r==0x32){
            assert(nr==6&&regs[0x31]==8&&regs[0x2C]==8&&regs[0x2D]==8);
            store16(rx,(uint16_t)raw.x);store16(rx+2,(uint16_t)raw.y);store16(rx+4,(uint16_t)raw.z);
        }else{
            assert(nr==1);rx[0]=regs[r];
        }
    }
    return 1;
}
#define main board_program
#include "main.c"
#undef main

static uint32_t seed=1;
static int16_t random_axis(void){
    seed=1664525UL*seed+1013904223UL;
    return (int16_t)((int32_t)((seed>>16)%591)-295);
}
static vec3_t random_vector(void){
    vec3_t a;
    do{a.x=random_axis();a.y=random_axis();a.z=random_axis();}while(!gravity_ok(a));
    return a;
}
static void angle_checks(void){
    vec3_t z={0,0,256};
    assert(tilt_angle(z,z)==0);
    assert(tilt_angle(z,(vec3_t){256,0,0})==900);
    assert(tilt_angle(z,(vec3_t){0,-256,0})==900);
    assert(tilt_angle(z,(vec3_t){0,0,-256})==1800);
    assert(tilt_angle(z,(vec3_t){128,128,181})==450);
    assert(!gravity_ok((vec3_t){0,0,0})&&!gravity_ok((vec3_t){-32768,32767,256}));
    double worst=0;
    for(unsigned i=0;i<100000;i++){
        vec3_t a=random_vector(),b=random_vector();
        double cosine=tilt_dot(a,b)/sqrt((double)tilt_dot(a,a)*tilt_dot(b,b));
        double exact=acos(fmax(-1.0,fmin(1.0,cosine)))*180/acos(-1.0);
        double diff=fabs(tilt_angle(a,b)/10.0-exact);
        worst=fmax(worst,diff);
        assert(diff<.07);
    }
    printf("100000 vector pairs, worst arithmetic error %.5f deg\n",worst);
}

static void test_limits(void){
    tilt_t t={.ref={0,0,256}};
    tilt_trigger(&t,200,1);
    assert(!t.waiting&&!t.latched);
    tilt_trigger(&t,201,10);
    tilt_trigger(&t,201,2009);
    assert(t.waiting&&!t.latched);
    tilt_trigger(&t,200,2010);
    assert(!t.waiting&&!t.latched);
    uint32_t start=UINT32_MAX-999;
    tilt_trigger(&t,201,start);
    tilt_trigger(&t,201,(uint32_t)(start+2000U));
    assert(t.latched&&!t.waiting);
    tilt_trigger(&t,151,1050);
    assert(t.latched);
    tilt_fault(&t);
    sample_t s={0};
    tilt_attach(&s,&t);
    assert(!s.valid&&!s.alarm&&t.latched);
    tilt_trigger(&t,150,1200);
    assert(!t.latched);
    tilt_update(&t,(vec3_t){128,0,222},1400);
    tilt_update(&t,(vec3_t){128,0,222},3500);
    assert(!t.latched&&t.waiting);
    tilt_fault(&t);
    assert(!t.valid&&!t.waiting);
    tilt_request(&t,4000);
    tilt_update(&t,(vec3_t){0,0,256},4250);
    assert(!t.count);
    tilt_update(&t,(vec3_t){0,0,256},4300);
    tilt_update(&t,(vec3_t){30,0,254},4400);
    assert(t.zero==ZERO_REJECTED&&t.ref.z==256);
    tilt_request(&t,4500);
    for(int i=0;i<3;i++)tilt_update(&t,(vec3_t){-256,0,0},4500+i*100);
    for(int i=0;i<8;i++)tilt_update(&t,(vec3_t){-256,0,0},4800+i*100);
    assert(t.zero==ZERO_SET&&t.ref.x==-256&&t.angle==0);
    tilt_update(&t,(vec3_t){0,0,256},5600);
    assert(t.angle==900);
}
static void transport_checks(void){
    assert(!tilt_start());
    regs[0]=0xE5;refuse=1;
    assert(!tilt_start());
    refuse=0;
    assert(tilt_start());
    vec3_t readback;
    raw=(vec3_t){-125,1,-222};
    stale=1;assert(!tilt_read(&readback));
    stale=0;assert(tilt_read(&readback));
    assert(readback.x==-125&&readback.y==1&&readback.z==-222);
    online=0;assert(!tilt_read(&readback));
    online=1;
}
int main(void){
    angle_checks();
    test_limits();
    transport_checks();
    full_run=1;
    if(!setjmp(done)){board_program();assert(0);}
    puts(serial);
    printf("First alert at %u ms\n",(unsigned)first_sound);
    unsigned lines=0,n;
    for(char *p=serial;(p=strstr(p,"S="))!=NULL;p+=2){
        assert(sscanf(p,"S=%u",&n)==1&&n==lines);
        ++lines;
    }
    assert(lines==11);
    assert(first_sound>=3000&&first_sound<=3150);
    assert(strstr(serial,"TILT=30.0 ZERO=0 WAIT=1"));
    assert(strstr(serial,"TILT=0.0 ZERO=2"));
    assert(strstr(serial,"TILT=ERR ZERO=2 WAIT=0 VALID=0 ALARM=0"));
    assert(tilt.latched&&tilt.valid&&tilt.zero==ZERO_SET&&led);
    return 0;
}
