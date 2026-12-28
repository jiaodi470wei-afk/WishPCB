#include <stdint.h>
#include "board.h"
#include "platform.h"
#include "window.h"

// RM0008, RM0360 and RM0316, DMA request mapping. TIM3_UP selects DMA1 channel 3 on both
// targets. No other requests to this channel are enabled.
#define T1 0x40012c00u
#define T3 0x40000400u
#define DMA 0x40020000u
#define CCR3 REG(DMA+0x30u)
#define NDTR REG(DMA+0x34u)
#define COUNTDOWN (F_CPU/1000u)
static volatile uint8_t ring[RING_SIZE] __attribute__((aligned(4)));
static uint32_t sequence;

_Static_assert(F_CPU==PERIOD*SAMPLE_HZ && PERIOD<=65536u,"inexact rate");
_Static_assert(PRE+POST+1u+1024u<=RING_SIZE && RING_SIZE<=65535u,"insufficient history");
_Static_assert(DMA_INPUT==PA+(AHB_GPIO?0x10u:8u),"GPIO IDR mismatch");
_Static_assert(F_CPU==48000000u||F_CPU==72000000u,"unknown clock tree");

static void lamp(uint8_t on){
#if INDICATOR
    drive(28,!on);
#else
    (void)on;
#endif
}
static void setup(void){
    board_clock();
    AHB|=BIT(0); APB1|=BIT(1); /* DMA1, TIM3 */
    (void)APB1;
    for(unsigned p=0;p<8;p++)configure(p,p<CHANNELS?IN:ANALOG,0);
#if F303
    input(18); /* PB2 shares the F1 strap resistor, boot uses nBOOT1. */
#endif
#if ARM_KEY
    input(29);
#endif
#if INDICATOR
    output(28,1);
#endif
#if CAL_HZ
    _Static_assert(F_CPU==24u*CAL_PERIOD*CAL_HZ && (CAL_PERIOD&1)==0 && CAL_PERIOD<=65536u,"inexact calibration");
    APB2|=BIT(11); (void)APB2;
    REG(T1+0x28)=23;
    REG(T1+0x2c)=CAL_PERIOD-1u;
    REG(T1+0x34)=CAL_PERIOD/2u;
    REG(T1+0x18)=(6u<<4)|BIT(3);
    REG(T1+0x20)=1;
    REG(T1+0x44)=BIT(15);
    REG(T1+0x14)=1;
    configure(8,ALT,CAL_AF); /* F0 AF2, F3 AF6, F1 default */
    REG(T1)=BIT(7)|1;
#endif
    uart_init();
}
static void send(const char *p){while(*p)emit((uint8_t)*p++);}
static void hex(uint32_t n,unsigned width){
    while(width--)emit("0123456789ABCDEF"[(n>>(width*4))&15u]);
}
static int read_char(void){
    const u32 flags=USART_SR(UART1);
    if(flags&15u){
        (void)USART_RX(UART1);
#if AHB_GPIO
        REG(UART1+0x20u)=flags&15u;
#endif
        return -2;
    }
    return (flags&BIT(5))?(int)(USART_RX(UART1)&255u):-1;
}
static void begin_dma(void){
    REG(T3)=0;
    REG(T3+0x0c)=0;
    REG(T3+0x28)=0;
    REG(T3+0x2c)=PERIOD-1u;
    REG(T3+0x14)=1; /* load PSC/ARR before enabling update request */
    REG(T3+0x10)=0;
    CCR3=0;
    REG(DMA+4)=15u<<8;
    REG(DMA+0x38)=DMA_INPUT;
    REG(DMA+0x3c)=(u32)(uintptr_t)ring;
    NDTR=RING_SIZE;
    // PSIZE word, MSIZE byte: GPIOA[7:0] in a single simultaneous read.
    CCR3=(3u<<12)|(2u<<8)|BIT(7)|BIT(5)|BIT(0);
    REG(T3+0x0c)=BIT(8);
}
static inline u32 cycle_stamp(void){
    u32 ms,x;
    do{ms=ticks;x=CVR;}while(ms!=ticks);
    return ms*COUNTDOWN+(COUNTDOWN-1u-x);
}
static inline u32 position(void){
    u32 n=NDTR;
    return n?RING_SIZE-n:0;
}
static inline u32 diff(u32 prev,u32 cur){
    return cur>=prev?cur-prev:RING_SIZE-prev+cur;
}
static int record(Trigger t,Window *w){
    begin_dma();
    uint32_t now=cycle_stamp(),last=0,total=0,progress=now_ms();
    uint32_t started=now;
    int state=PENDING;
    REG(T3)=1;
    for(;;){
        const u32 current=position();
        const u32 stamp=cycle_stamp();
        if(REG(DMA)&BIT(11)){state=DMA_FAULT;break;}
        if((u32)(stamp-now)>=RING_SIZE*PERIOD){state=OVERWRITE;break;}
        now=stamp;
        const int cmd=read_char();
        if(cmd=='X'||cmd==-2){state=CANCELLED;break;}
        const u32 written=diff(last,current);
        if(written==0){
            if((u32)(now_ms()-progress)>10u){state=SAMPLER_STOPPED;break;}
            continue;
        }
        progress=now_ms();
        last=current;
        total+=written;
        // Wait for small contiguous blocks to amortize cursor reads. Use
        // the full DMA pointer, never an assumed number of new samples.
        if(total-w->cursor<CHUNK && !w->end)continue;
        __asm__ volatile ("dmb" ::: "memory");
        state=advance_window(w,t,ring,RING_SIZE,total,PRE,POST,TIMEOUT_POINTS);
        if(state!=PENDING)break;
    }
    REG(T3)=0;
    REG(T3+0x0c)=0;
    CCR3&=~1u;
    (void)CCR3;
    __asm__ volatile ("dmb" ::: "memory");
    if(REG(DMA)&BIT(11))return DMA_FAULT;
    if(state==MATCHED){
        total+=diff(last,position());
        const u32 done=cycle_stamp();
        if(done-now>=RING_SIZE*PERIOD || total-w->first>RING_SIZE)return OVERWRITE;
        // Detect stalls or missed blocks, including whole cursor turns.
        // This is a sanity bound, not a hardware claim of zero jitter.
        int32_t late=(int32_t)((done-started)-total*PERIOD);
        if(late>(int32_t)(PERIOD*2+640)||late<-(int32_t)(PERIOD*2+640))return SAMPLER_STOPPED;
    }
    return state;
}

static void export_frame(Trigger t,const Window *w){
    const u32 start=w->first%RING_SIZE;
    u32 crc=0xffffffffu;
    for(u32 j=0;j<FRAME;j++)crc=crc_byte(crc,ring[(start+j)%RING_SIZE]&INPUT_MASK);
    send("DATA " PROFILE " ");
    hex(++sequence,8);emit(' ');hex(t.mask,2);hex(t.value,2);hex(t.edge,2);emit(' ');
    hex(FRAME,4);emit(' ');hex(crc^0xffffffffu,8);emit('\n');
    for(u32 j=0;j<FRAME;j++)emit(ring[(start+j)%RING_SIZE]&INPUT_MASK);
    emit('\n');
}
static void acquire(Trigger t){
    Window w={0};
    lamp(1);
    send("ARMED " PROFILE "\n");
    int state=record(t,&w);
    if(state==MATCHED)export_frame(t,&w);
    else{
        send(state==TIMED_OUT?"ERR TIMEOUT\n":state==OVERWRITE?"ERR OVERRUN\n":
            state==CANCELLED?"ERR CANCEL\n":state==DMA_FAULT?"ERR DMA\n":"ERR CLOCK\n");
        for(unsigned i=0;i<3;i++){
            lamp(0);wait_ms(70);lamp(1);wait_ms(70);
        }
    }
    lamp(0);
}
static int arm_pressed(void){
#if ARM_KEY
    static uint8_t previous,stable;
    static u32 changed;
    uint8_t pressed=!sense(29);
    if(previous!=pressed){previous=pressed;changed=now_ms();}
    if(stable!=previous && now_ms()-changed>=20){
        stable=previous;
        return stable;
    }
#endif
    return 0;
}
int main(void){
    setup();
    Trigger last={1,1,1};
    char line[10];
    unsigned n=0;
    for(;;){
        int c=read_char();
        if(c==-2)n=sizeof(line);
        if(c=='\n'){
            Trigger request;
            if(n==1&&line[0]=='?')send("WPLOGIC 1 " PROFILE "\n");
            else if(n==1&&line[0]=='X')send("IDLE\n");
            else if(decode_trigger(line,n,INPUT_MASK,&request)){
                last=request;
                acquire(last);
            }else if(n)send("ERR COMMAND\n");
            n=0;
        }else if(c>=0&&c!='\r'&&n<sizeof(line))line[n++]=(char)c;
        if(arm_pressed()){n=0;acquire(last);}
    }
}
