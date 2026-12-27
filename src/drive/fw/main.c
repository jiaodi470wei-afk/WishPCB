#include "board.h"
#include "protocol.h"
#include "platform.h"

/* STM32F030x8 RM0360 / STM32F103x8 RM0008. On the F103, APB1 is /2
 * and the timer clock multiplier is 2. Both PWM clocks equal F_CPU. */
#define TIM1_BASE 0x40012c00u
#define TIM2_BASE 0x40000000u
#define TIM3_BASE 0x40000400u
#define TIM4_BASE 0x40000800u
#define PWM_BASE (F030 ? TIM1_BASE : TIM3_BASE)
#define ENC_BASE (F030 ? TIM3_BASE : TIM2_BASE)
#define CNT(base) REG((base)+0x24u)
#define CCR(ch) REG(PWM_BASE+0x34u+4u*((ch)-1u))
#define IWDG 0x40003000u
_Static_assert(F_CPU==(PWM_TOP+1u)*PWM_HZ,"clock/duty mismatch");
_Static_assert(!F030 || AXES==1,"encoder timer allocation");
static Motion motion;
static Decoder decoder;
static uint8_t outgoing[TX_BYTES],tx_index;
static uint32_t last_report;

static void encoder(uint32_t timer,uint8_t a,uint8_t b){
    configure(a,F030?ALT:IN,1);
    configure(b,F030?ALT:IN,1);
    REG(timer)=0;
    REG(timer+0x20)=0;
    REG(timer+0x28)=0;
    REG(timer+0x2c)=65535;
    /* CC1S=01, CC2S=01. IC1F=IC2F=0011, 8 consecutive fCK_INT samples. */
    REG(timer+0x18)=0x3131u;
    REG(timer+8)=3u;                   /* SMS=011, all quadrature transitions */
    REG(timer+0x20)=BIT(0)|BIT(4);
    REG(timer+0x14)=1;
    CNT(timer)=0;
    REG(timer)=1;
}

static void inputs(void){
    output(PIN_PERMIT,0);
    output(PIN_ARM_CLK,0);
    input(PIN_DRIVE_GO);
    input(PIN_KEY_N);
    output(PIN_LED_N,1);
    output(PIN_DA1,0);
    output(PIN_DA2,0);
#if AXES==2
    output(PIN_DB1,0);
    output(PIN_DB2,0);
#endif
#if SEPARATE_PWM
    output(PIN_PWM_A,0);
#if AXES==2
    output(PIN_PWM_B,0);
#endif
#else
    input(PIN_FAULT_N);
#endif
#if F030
    APB1|=BIT(1);
#else
    APB1|=BIT(0)|(AXES==2?BIT(2):0u);
#endif
    (void)APB1;
    encoder(ENC_BASE,PIN_E1A,PIN_E1B);
#if AXES==2
    encoder(TIM4_BASE,PIN_E2A,PIN_E2B);
#endif
}

#if ENABLE_DRIVE
static void pwm_pin(uint8_t gpio,unsigned ch){
    unsigned pos=ch-1;
    field(PWM_BASE+0x18+4*(pos>>1),8*(pos&1),255,0x68);
    CCR(ch)=SEPARATE_PWM?PWM_TOP+1u:0u;
    REG(PWM_BASE+0x20)|=BIT(4*pos);
    configure(gpio,ALT,F030?2:0);
}

static void pwm_start(void){
#if F030
    APB2|=BIT(11);(void)APB2;
#else
    APB1|=BIT(1);(void)APB1;
#endif
    REG(PWM_BASE)=0;
    REG(PWM_BASE+0x28)=0;
    REG(PWM_BASE+0x2c)=PWM_TOP;
#if SEPARATE_PWM
    pwm_pin(PIN_PWM_A,1);
#if AXES==2
    pwm_pin(PIN_PWM_B,4);
#endif
#else
    pwm_pin(PIN_DA1,1);
    pwm_pin(PIN_DA2,F030?4:2);
#if AXES==2
    pwm_pin(PIN_DB1,4);
    pwm_pin(PIN_DB2,3);
#endif
#endif
    REG(PWM_BASE+0x14)=1;
    if(F030)REG(PWM_BASE+0x44)=BIT(15); /* TIM1 MOE */
    REG(PWM_BASE)=BIT(7)|1;
}
static void power_axis(unsigned i,int per_mille){
    unsigned compare=(PWM_TOP+1u)*(unsigned)magnitude(per_mille)/1000u;
#if SEPARATE_PWM
    /* TB6612 stop = both IN low and PWM high. PWM low is short brake.
     * On leaving coast, preload a bounded pulse before enabling direction. */
    uint8_t p=PIN_DA1,n=PIN_DA2;
#if AXES==2
    if(i){p=PIN_DB1;n=PIN_DB2;}
#endif
    const unsigned ch=i?4:1;
    if(!per_mille){
        drive(p,0);drive(n,0);
        CCR(ch)=PWM_TOP+1u;
    }else{
        unsigned from_stop=CCR(ch)>PWM_TOP;
        CCR(ch)=compare;
        if(from_stop)REG(PWM_BASE+0x14)=1;
        drive(per_mille>0?n:p,0);
        drive(per_mille>0?p:n,1);
    }
#else
    /* DRV8833 fast decay. The inactive polarity input stays low. */
    CCR(i?4:1)=per_mille>0?compare:0;
    CCR(i?3:F030?4:2)=per_mille<0?compare:0;
#endif
}

static void watchdog_start(void){
    REG(IWDG)=0xcccc;
    REG(IWDG)=0x5555;
    REG(IWDG+4)=0;
    REG(IWDG+8)=999;
    if(!wait_bits(&REG(IWDG+12),3u,0))fault();
    REG(IWDG)=0xaaaa;
}
#endif

static void outputs(void){
#if ENABLE_DRIVE
    /* Remove permission before any other operation on a fault. Only the
     * tick handler can create the single rising edge of the arm clock. */
    if(motion.state==OFF)drive(PIN_PERMIT,0);
    if(motion.state!=CLOCK_HIGH)drive(PIN_ARM_CLK,0);
    for(unsigned i=0;i<AXES;i++)power_axis(i,motion.state==ACTIVE?motion.axis[i].duty:0);
    if(motion.state!=OFF)drive(PIN_PERMIT,1);
    if(motion.state==CLOCK_HIGH)drive(PIN_ARM_CLK,1);
#endif
    drive(PIN_LED_N,motion.state!=ACTIVE);
}
static void serial_poll(uint32_t now){
    uint32_t sr=USART_SR(UART1);
    if(sr&15u){
        (void)USART_RX(UART1);
#if F030
        REG(UART1+0x20)=15;
#endif
        decoder.index=0;
        disable_drive(&motion,BAD_FRAME);
        outputs();
    }else if(sr&BIT(5)){
        receive_byte(&decoder,&motion,now,(uint8_t)USART_RX(UART1));
        if(motion.state==OFF)outputs();
    }
    /* Never wait for TXE. Host backpressure cannot pause the control loop. */
    if(tx_index<TX_BYTES && (sr&BIT(7)))USART_TX(UART1)=outgoing[tx_index++];
}

int main(void){
    (void)emit; /* this application never uses the blocking platform writer */
    board_clock();
    inputs();
    uart_init();
    tx_index=TX_BYTES;
#if ENABLE_DRIVE
    pwm_start();
    watchdog_start();
#endif
    uint32_t time=now_ms();
    last_report=time-REPORT_MS;
    for(;;){
        uint32_t now=now_ms();
        if(now!=time){
            if((uint32_t)(now-time)!=1u)disable_drive(&motion,OVERRUN);
            time=now;
            uint16_t counts[2]={(uint16_t)CNT(ENC_BASE),0};
#if AXES==2
            counts[1]=(uint16_t)CNT(TIM4_BASE);
#endif
            uint8_t key=!sense(PIN_KEY_N),gate=sense(PIN_DRIVE_GO),fault_n=1;
#if !SEPARATE_PWM
            fault_n=sense(PIN_FAULT_N);
#endif
            partial_frame(&decoder,&motion,now);
            motion_tick(&motion,now,counts,key,gate,fault_n);
            outputs();
            if((uint32_t)(now-last_report)>=REPORT_MS && tx_index==TX_BYTES){
                last_report=now;
                status_frame(&motion,outgoing,key,gate,fault_n);
                tx_index=0;
            }
#if ENABLE_DRIVE
            REG(IWDG)=0xaaaa; /* refresh only after a complete tick */
#endif
        }
        serial_poll(now);
    }
}
