/* Compile alongside *generated* main.c. Only the hardware access header is
 * replaced. All protocol, counters, control logic and PWM writes run in C. */
#include <stdio.h>
#include <stdlib.h>
#include <assert.h>
#define main embedded
#include "main.c"
#undef main

static uint16_t counts[2],sequence;
static uint8_t error_n=1;
static int speed(void){return (int)((MAX_RPM+MIN_RPM)/2);}
static void reset_case(void){
    memset(&motion,0,sizeof motion);
    memset(&decoder,0,sizeof decoder);
    go=0;contact=1;error_n=1;
    tx_index=TX_BYTES;
    sequence=65530;
    counts[0]=65530;counts[1]=5;
    fake_now=UINT32_MAX-166;
    outputs();
}
static void received(uint8_t c){
    uart_rx=c;uart_sr=BIT(5);
    serial_poll(fake_now);
    uart_sr=0;
}
static void send_id(int op,int a,int b,uint32_t id,int corrupt){
    uint8_t p[RX_BYTES]={0xa5,0x5a,(uint8_t)op,AXES};
    write16(p+4,sequence++);
    write16(p+6,(uint16_t)a);write16(p+8,(uint16_t)b);
    write16(p+10,(uint16_t)id);write16(p+12,id>>16);
    write16(p+14,(uint16_t)(crc16(p,14)^corrupt));
    for(unsigned i=0;i<sizeof p;i++)received(p[i]);
}
static void send_frame(int op,int a,int b){send_id(op,a,b,CONFIG_ID,0);}
static void step(int pressed,int da,int db){
    counts[0]=(uint16_t)(counts[0]+da);counts[1]=(uint16_t)(counts[1]+db);
    fake_now++;
    if(!contact)go=0;
    partial_frame(&decoder,&motion,fake_now);
    motion_tick(&motion,fake_now,counts,pressed,go,error_n);
    outputs();
    if(!ENABLE_DRIVE)assert(!pins[PIN_PERMIT] && !pins[PIN_ARM_CLK]);
}
static void idle_ms(int ms,int pressed){
    for(int t=0;t<ms;t++){if(t%30==0)send_frame(IDLE_CMD,0,0);step(pressed,0,0);}
}
static void stopped(int cause){
    assert(motion.trip==cause && motion.state==OFF && !go && !pins[PIN_PERMIT] && !pins[PIN_ARM_CLK]);
    assert(motion.axis[0].duty==0 && motion.axis[1].duty==0);
}
static void arm(void){
    reset_case();
    idle_ms(220,1); /* A button held at power-up cannot arm. */
    assert(!go);
    idle_ms(60,0);
    idle_ms(40,1);
    assert(go && pins[PIN_ARM_CLK]);
    step(1,0,0);
    assert(!pins[PIN_ARM_CLK] && go && motion.state==ACTIVE);
    idle_ms(60,0);
    assert(go && motion.ready && motion.axis[0].duty==0);
}
static void moving(void){
    int rate=speed();
    for(int t=0;t<440;t++){
        if(t%30==0)send_frame(SET_CMD,rate,AXES==2?-rate:0);
        int16_t old=motion.axis[0].duty;
        step(0,t>0 && t%50==0,AXES==2 && t>0 && t%50==0?-1:0);
        assert(go && motion.state==ACTIVE);
        assert(abs(motion.axis[0].duty-old)<=SLEW);
    }
    assert(motion.axis[0].duty>0 && motion.axis[0].duty<=DUTY_CAP);
    if(AXES==2)assert(motion.axis[1].duty<0);
#if ENABLE_DRIVE
#if SEPARATE_PWM
    assert(pins[PIN_DA1] && !pins[PIN_DA2] && CCR(1)>0 && CCR(1)<=PWM_TOP);
#if AXES==2
    assert(!pins[PIN_DB1] && pins[PIN_DB2] && CCR(4)>0);
#endif
#else
    assert(CCR(1)>0 && CCR(F030?4:2)==0);
#if AXES==2
    assert(CCR(3)>0 && CCR(4)==0);
#endif
#endif
#endif
}
static void tests(void){
    inputs();
    assert(!go && !pins[PIN_PERMIT] && !pins[PIN_ARM_CLK]);
    assert(REG(ENC_BASE+8)==3 && REG(ENC_BASE+0x18)==0x3131);
    assert(modes[PIN_E1A]==(F030?ALT:IN) && afn[PIN_E1A]==1);
#if AXES==2
    assert(REG(TIM4_BASE+8)==3 && REG(TIM4_BASE+0x2c)==65535);
#endif
    assert(crc16((uint8_t*)"123456789",9)==0x29b1);
    reset_case();
    for(int t=0;t<200;t++)step(0,t%25==0,t%50==0?-1:0);
    assert(motion.axis[0].rpm10==24000/(int)CPR);
    if(AXES==2)assert(motion.axis[1].rpm10==-12000/(int)CPR);
    assert(motion.axis[0].previous==2);
    uint8_t p[TX_BYTES];
    status_frame(&motion,p,0,go,error_n);
    assert(read16(p+26)==crc16(p,26));
    assert(signed16(p+10)==motion.axis[0].rpm10);
    assert(signed16(p+12)==motion.axis[1].rpm10);
    if(!ENABLE_DRIVE){
        idle_ms(200,0);idle_ms(50,1);
        send_frame(SET_CMD,speed(),0);step(0,0,0);
        stopped(OK);
        assert(REG(PWM_BASE)==0);
        return;
    }
#if ENABLE_DRIVE
    pwm_start();watchdog_start();
    assert(REG(IWDG)==0xaaaa && REG(PWM_BASE+0x2c)==PWM_TOP && REG(PWM_BASE)&1);
    if(F030)assert(REG(TIM1_BASE+0x44)&BIT(15));
#endif
    reset_case();send_frame(SET_CMD,speed(),0);stopped(NOT_ZERO);
    reset_case();contact=0;idle_ms(220,0);idle_ms(41,1);stopped(INTERLOCK);
    arm();moving();
    /* Disconnection asynchronously clears Q. A bounced contact that has
     * already closed when the CPU samples it must still require re-arming. */
    go=0;step(0,0,0);stopped(INTERLOCK);
    idle_ms(400,1);assert(!go && motion.state!=ACTIVE);
    send_frame(SET_CMD,speed(),0);stopped(NOT_ZERO);
    arm();moving();send_frame(SET_CMD,speed(),0);
    for(unsigned t=1;t<TIMEOUT_MS;t++){
        step(0,t%50==0,AXES==2 && t%50==0?-1:0);
        assert(go);
    }
    step(0,0,0);stopped(LINK_LOSS);
    arm();moving();send_id(SET_CMD,0,0,CONFIG_ID,1);stopped(BAD_FRAME);
    arm();send_id(IDLE_CMD,0,0,CONFIG_ID^1u,0);stopped(BAD_FRAME);
    arm();sequence--;send_frame(IDLE_CMD,0,0);stopped(SEQUENCE);
    arm();send_frame(SET_CMD,MAX_RPM+1,0);stopped(BAD_FRAME);
    arm();send_frame(SET_CMD,-32768,0);stopped(BAD_FRAME);
    if(AXES==1){arm();send_frame(SET_CMD,0,MIN_RPM);stopped(BAD_FRAME);}
    arm();received(0xa5);for(int t=0;t<15;t++)step(0,0,0);stopped(BAD_FRAME);
    arm();uart_sr=BIT(3);serial_poll(fake_now);uart_sr=0;stopped(BAD_FRAME);
    arm();moving();send_frame(DISABLE_CMD,0,0);stopped(STOP_CMD);
    arm();moving();for(int t=0;t<40;t++)step(1,0,0);stopped(KEY_STOP);
    arm();moving();error_n=0;step(0,0,0);stopped(DRIVER);
    for(unsigned i=0;i<AXES;i++){
        arm();moving();
        step(0,i?1:-3,i?3:-1);stopped(REVERSED_A+i);
        arm();
        for(unsigned j=0;j<FEEDBACK_MS+30 && go;j++){
            if(j%30==0)send_frame(SET_CMD,speed(),AXES==2?-speed():0);
            step(0,i==1 && j>0 && j%50==0,i==0 && j>0 && j%50==0?-1:0);
        }
        stopped(LOST_A+i);
        arm();
        for(unsigned j=0;j<100 && go;j++){
            if(j%30==0)send_frame(SET_CMD,speed(),AXES==2?-speed():0);
            step(0,i || j<15?0:100,i && j>=15?-100:0);
        }
        stopped(FAST_A+i);
    }
    arm();moving();
    int zero=0,reversed=0;
    for(int t=0;t<2500 && !reversed;t++){
        if(t%30==0)send_frame(SET_CMD,-speed(),0);
        int forward=motion.axis[0].duty>0;
        step(0,forward && t%40==0,(AXES==2 && motion.axis[1].duty<0 && t%40==0)?-1:0);
        assert(go);
        if(!motion.axis[0].duty)zero++;
        if(motion.axis[0].duty<0){
            assert(zero && motion.axis[0].quiet>=QUIET_MS);
            reversed=1;
        }
    }
    assert(reversed);
}
/* Synthetic feedback only. The mechanical model is explicitly separated
 * from the firmware. One inertial pole and a quantized angle for each motor.
 * Do not infer real settling time, stopping distance or stability from it. */
static void trace_scenario(int scenario){
    reset_case();
    double rpm[2]={0,0},phase[2]={0,0};
    int last=-1,reason=0;
    unsigned lost=0;
    int a_req=0,b_req=0;
    for(unsigned t=0;t<=4200+TIMEOUT_MS;t++){
        if(t%40==0 && (scenario!=0 || t<4000)){
            /* Serial interrupt just before motion_tick at timestamp t. */
            fake_now++;
            if(t<500 || (scenario==1 && t>=1800)){
                send_frame(IDLE_CMD,0,0);
                a_req=b_req=0;
            }else if(!reason){
                a_req=bound(MAX_RPM*3/5,MIN_RPM,MAX_RPM);
                b_req=AXES==2?bound(MAX_RPM*2/5,MIN_RPM,MAX_RPM):0;
                if(scenario==0 && t>=1850)a_req=-a_req;
                send_frame(SET_CMD,a_req,b_req);
            }
            fake_now--;
        }
        if(scenario==1)contact=t<1800 || t>=1880;
        int delta[2]={0,0};
        for(unsigned i=0;i<AXES;i++){
            double goal=go?motion.axis[i].duty*(double)MAX_RPM/700.0:0;
            rpm[i]+=(goal-rpm[i])/(i?125.0:90.0);
            phase[i]+=rpm[i]*(double)CPR/60000.0;
            int q=(int)phase[i];
            phase[i]-=q;
            if(scenario!=2 || i!=AXES-1 || t<1800)delta[i]=q;
        }
        step(t>=300 && t<370,delta[0],delta[1]);
        if(motion.trip && !reason){reason=motion.trip;lost=t;}
        int marker=motion.state*128+motion.trip*4+go*2+contact;
        if(t%10==0 || marker!=last){
            printf("%d,%u,%d,%d,%d,%d,%d,%d,%u,%u,%u,%u,%u\n",scenario,t,
                   a_req,b_req,motion.axis[0].rpm10,motion.axis[1].rpm10,motion.axis[0].duty,motion.axis[1].duty,
                   motion.state,motion.trip,go,contact,pins[PIN_ARM_CLK]);
            last=marker;
        }
        if(reason && scenario!=1 && t>lost+400)break;
        if(reason && scenario==1 && t>lost+1100)break;
    }
}
int main(int argc,char **argv){
    tests();
    if(argc==2 && strcmp(argv[1],"--trace")==0){
        assert(ENABLE_DRIVE);
        for(int k=0;k<3;k++)trace_scenario(k);
        return 0;
    }
    if(argc>1){
        /* Cross-language exchange with the generated Python module. */
        reset_case();
        assert(strlen(argv[1])==RX_BYTES*2);
        for(unsigned i=0;i<RX_BYTES;i++){
            unsigned c;
            assert(sscanf(argv[1]+2*i,"%2x",&c)==1);
            received((uint8_t)c);
        }
        if(ENABLE_DRIVE)assert(motion.state==PREPARE && motion.sequence==123);
        motion.axis[0].rpm10=-314;
        motion.axis[1].rpm10=AXES==2?78:0;
        uint8_t tx[TX_BYTES];
        status_frame(&motion,tx,0,go,1);
        for(unsigned i=0;i<sizeof tx;i++)printf("%02x",tx[i]);
        puts("");
    }else puts(ENABLE_DRIVE?"bench checks OK":"monitor checks OK");
    return 0;
}
