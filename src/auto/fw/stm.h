#pragma once
/* ST RM0360 (F030x8) / RM0008 (F103 medium density). GPIO identifiers
 * are port*16 + pin. No external crystal or output is assumed at reset. */
#include "stm32-clock.h"

/* An optimising freestanding compiler may turn array initialisers or
 * structure copies into these calls, even with -fno-builtin. Keep a minimal
 * byte implementation for unaligned data. Section GC drops unused functions. */
#include <stddef.h>
void *memset(void *dest,int value,size_t size) {
    volatile unsigned char *out=dest;
    while(size--)*out++=(unsigned char)value;
    return dest;
}
void *memcpy(void *restrict dest,const void *restrict src,size_t size) {
    volatile unsigned char *out=dest;
    const unsigned char *in=src;
    while(size--)*out++=*in++;
    return dest;
}
void *memmove(void *dest,const void *src,size_t size) {
    volatile unsigned char *out=dest;
    const unsigned char *in=src;
    if((uintptr_t)dest<(uintptr_t)src)while(size--)*out++=*in++;
    else while(size){--size;out[size]=in[size];}
    return dest;
}
int memcmp(const void *lhs,const void *rhs,size_t size) {
    const unsigned char *a=lhs,*b=rhs;
    while(size--){int diff=(int)*a++-(int)*b++;if(diff)return diff;}
    return 0;
}

int main(void);
void _start(void) {
    volatile u32 *p=&_sdata;
    const u32 *src=&_sidata;
    while(p<&_edata)*p++=*src++;
    for(p=&_sbss;p<&_ebss;)*p++=0;
    (void)main();
    fault();
}
static void board_clock(void) {
    sys_hz=clocks();
    if(!clock_ok)fault(); /* no sampling, writes or alarm if the timebase failed */
#if F030
    AHB|=BIT(17)|BIT(18)|BIT(19);
    (void)AHB;
#else
    APB2|=BIT(2)|BIT(3)|BIT(4)|(SWD_ONLY?BIT(0):0u);
    (void)APB2;
#if SWD_ONLY
    REG(0x40010004u)=BIT(25); /* free JTAG GPIO, keep SW-DP active */
#endif
#endif
    RVR=F_CPU/1000-1;
    CVR=0;
    CSR=7;
}
static inline u32 now_ms(void){return ticks;}
static inline void wait_ms(u32 ms){
    u32 start=ticks;
    while((u32)(ticks-start)<ms){}
}
static inline void wait_us(u32 us) {
    /* SysTick counts down. Only called for short delays with IRQs enabled. */
    while(us){
        u32 n=us>200?200:us;
        u32 start=CVR,clocks_needed=n*(F_CPU/1000000UL),elapsed;
        do{
            u32 next=CVR;
            elapsed=start>=next?start-next:start+F_CPU/1000UL-next;
        }while(elapsed<clocks_needed);
        us-=n;
    }
}
static inline u32 port(uint8_t p){return PA+(p>>4)*1024u;}
static inline void drive(uint8_t p,uint8_t high){
    REG(port(p)+(F030?0x18u:0x10u))=BIT((p&15)+(high?0:16));
}
static inline uint8_t sense(uint8_t p){
    return (REG(port(p)+(F030?0x10u:0x08u))>>(p&15))&1;
}
static inline void field(u32 addr,u32 shift,u32 mask,u32 bits){
    REG(addr)=(REG(addr)&~(mask<<shift))|(bits<<shift);
}
enum { IN=0, OUT=1, ALT=2, ANALOG=3, OPEN_DRAIN=4 };
static inline void configure(uint8_t p,uint8_t mode,uint8_t af){
    u32 b=port(p),n=p&15;
#if F030
    if(mode==ALT)field(b+0x20+(n>>3)*4,(n&7)*4,15,af);
    field(b+4,n,1,mode==OPEN_DRAIN);
    field(b+0x0c,n*2,3,0);
    field(b,n*2,3,mode==OPEN_DRAIN?OUT:mode);
#else
    (void)af;
    /* 2 MHz push-pull, AF push-pull, floating input, analog or open drain. */
    const u32 bits=mode==OUT?2:mode==ALT?10:mode==ANALOG?0:mode==OPEN_DRAIN?6:4;
    field(b+(n>>3)*4,(n&7)*4,15,bits);
#endif
}
static inline void output(uint8_t p,uint8_t high){drive(p,high);configure(p,OUT,0);}
static inline void input(uint8_t p){configure(p,IN,0);}
static inline void bus_pin(uint8_t p){drive(p,1);configure(p,OPEN_DRAIN,0);}
static inline void bus_set(uint8_t p,uint8_t high){drive(p,high);}

#if HAS_UART
#define UART1 0x40013800u
#define UART2 0x40004400u
#define UART3 0x40004800u
#define USART_SR(b) REG((b)+(F030?0x1cu:0u))
#define USART_TX(b) REG((b)+(F030?0x28u:4u))
#define USART_RX(b) REG((b)+(F030?0x24u:4u))
static void serial_port(u32 base,uint8_t tx,uint8_t rx,u32 divisor){
    configure(tx,ALT,1);
    configure(rx,F030?ALT:IN,1);
    REG(base+(F030?12u:8u))=divisor;
    REG(base+(F030?0u:12u))=BIT(F030?0:13)|BIT(2)|BIT(3);
}
static void uart_init(void){
#if HAS_UART1
    APB2|=BIT(14);
    (void)APB2;
    serial_port(UART1,9,10,BAUD_REG1);
#endif
#if HAS_UART2
    APB1|=BIT(17);
    (void)APB1;
    serial_port(UART2,2,3,BAUD_REG2);
#endif
#if HAS_UART3
    APB1|=BIT(18);
    (void)APB1;
    serial_port(UART3,26,27,BAUD_REG3);
#endif
}
static inline void put_char(u32 base,uint8_t b){
    if(wait_bits(&USART_SR(base),BIT(7),BIT(7)))USART_TX(base)=b;
    else tx_error=1;
}
static void emit(uint8_t b){
    if(HAS_UART1)put_char(UART1,b);
    if(HAS_UART2)put_char(UART2,b);
    if(HAS_UART3)put_char(UART3,b);
}
#if SLOT_COUNT || HAS_BANK
static int receive(void){
    if(HAS_UART1&&(USART_SR(UART1)&BIT(5)))return USART_RX(UART1)&255;
    if(HAS_UART2&&(USART_SR(UART2)&BIT(5)))return USART_RX(UART2)&255;
    if(HAS_UART3&&(USART_SR(UART3)&BIT(5)))return USART_RX(UART3)&255;
    return -1;
}
#endif
#endif

#if ADC_COUNT
#define ADC1 0x40012400u
#define ADC_CTRL REG(ADC1+8u)
static uint8_t adc_begin(void){
    for(uint8_t i=0;i<ADC_COUNT;++i)configure(analog_pins[i],ANALOG,0);
    APB2|=BIT(9);
    (void)APB2;
#if F030
    REG(ADC1+0x10u)=BIT(31); /* PCLK/4, at most 12 MHz */
    ADC_CTRL=BIT(31);
    if(!wait_bits(&ADC_CTRL,BIT(31),0))return 0;
    wait_us(10);
    REG(ADC1+0x14u)=7; /* 239.5 sampling cycles */
    REG(ADC1)=BIT(0);
    ADC_CTRL=BIT(0);
    return wait_bits(&REG(ADC1),BIT(0),BIT(0));
#else
    /* PCLK2/6 when PLL is active. Direct 8 MHz oscillator uses the reset /2. */
    REG(ADC1+0x10u)=0x3fffffffu; /* channels 0..9, long sampling time */
    ADC_CTRL=BIT(0)|(7u<<17)|BIT(20);
    wait_us(10);
    ADC_CTRL|=BIT(3);
    if(!wait_bits(&ADC_CTRL,BIT(3),0))return 0;
    ADC_CTRL|=BIT(2);
    return wait_bits(&ADC_CTRL,BIT(2),0);
#endif
}
static uint16_t adc_read(uint8_t channel){
#if F030
    if(ADC_CTRL&BIT(2))return 0xffff;
    REG(ADC1+0x28u)=BIT(channel);
    REG(ADC1)=BIT(2)|BIT(3)|BIT(4);
    ADC_CTRL|=BIT(2);
    if(!wait_bits(&REG(ADC1),BIT(2),BIT(2)))return 0xffff;
    return (uint16_t)REG(ADC1+0x40u);
#else
    REG(ADC1+0x34u)=channel;
    REG(ADC1)=0;
    ADC_CTRL|=BIT(22);
    if(!wait_bits(&REG(ADC1),BIT(1),BIT(1)))return 0xffff;
    return (uint16_t)REG(ADC1+0x4cu);
#endif
}
#endif

#if TEST_PWM && PWM_COUNT
static void pwm_test(void){
    for(uint8_t i=0;i<PWM_COUNT;++i){
        uint8_t t=pwm_lines[i].timer,c=pwm_lines[i].channel-1;
        u32 addr;
        if(t==1){APB2|=BIT(11);addr=0x40012c00u;}
        else if(t==3){APB1|=BIT(1);addr=0x40000400u;}
#if F030
        else if(t==16){APB2|=BIT(17);addr=0x40014400u;}
        else if(t==17){APB2|=BIT(18);addr=0x40014800u;}
#else
        else if(t==4){APB1|=BIT(2);addr=0x40000800u;}
#endif
        else {fault();return;}
        (void)APB2;(void)APB1;
        /* Timer APB1 clock is doubled by hardware when the bus divides by 2. */
        REG(addr+0x28u)=F_CPU/1000000UL-1;
        REG(addr+0x2cu)=999;
        field(addr+0x18u+4*(c>>1),8*(c&1),255,0x68);
        REG(addr+0x34u+4*c)=250;
        REG(addr+0x20u)|=BIT(4*c);
        if(t==1||t>=16)REG(addr+0x44u)|=BIT(15);
        REG(addr+0x14u)=1;
        REG(addr)=1;
        configure(pwm_lines[i].pin,ALT,t==3?1:2);
    }
}
#endif
