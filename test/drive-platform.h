/* Host-only STM32 register and pin doubles. No devices or ports are opened. */
#pragma once
#include <assert.h>
#include <string.h>
#include <stdint.h>
#define BIT(n) (1u << (n))
enum { IN=0, OUT=1, ALT=2 };
static uint32_t apb1,apb2,uart_sr,uart_tx,uart_rx,addresses[80],values[80],nvalues;
static uint8_t pins[64],modes[64],afn[64],go,contact=1;
static uint32_t fake_now;
static uint32_t *reg_at(uint32_t k){
    for(unsigned i=0;i<nvalues;i++)if(addresses[i]==k)return &values[i];
    assert(nvalues<80);
    addresses[nvalues]=k;
    return &values[nvalues++];
}
#define REG(a) (*reg_at(a))
#define APB1 apb1
#define APB2 apb2
#define UART1 0x40013800u
#define USART_SR(b) uart_sr
#define USART_TX(b) uart_tx
#define USART_RX(b) uart_rx
static inline void field(uint32_t a,uint32_t s,uint32_t mask,uint32_t bits){
    uint32_t *p=reg_at(a);
    *p=(*p&~(mask<<s))|(bits<<s);
}
static inline void drive(uint8_t p,uint8_t high){
    assert(p<64);
    if(p==PIN_PERMIT && !high)go=0;
    if(p==PIN_ARM_CLK && high && !pins[p] && pins[PIN_PERMIT] && contact)go=1;
    pins[p]=high;
}
static inline void configure(uint8_t p,uint8_t mode,uint8_t af){modes[p]=mode;afn[p]=af;}
static inline void output(uint8_t p,uint8_t v){configure(p,OUT,0);drive(p,v);}
static inline void input(uint8_t p){configure(p,IN,0);}
static inline uint8_t sense(uint8_t p){return pins[p];}
static inline void fault(void){assert(!"platform fault");}
static inline int wait_bits(volatile uint32_t *r,uint32_t mask,uint32_t value){return (*r&mask)==value;}
static inline uint32_t now_ms(void){return fake_now;}
static inline void uart_init(void){}
static inline void board_clock(void){apb1=apb2=0;}
static inline void emit(uint8_t b){(void)b;}
