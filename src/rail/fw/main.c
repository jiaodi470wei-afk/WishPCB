#include <stdint.h>
#include "board.h"
#include "platform.h"
#include "bus.h"
#include "window.h"
#include "store.h"

static void send(const char *p){while(*p)emit((uint8_t)*p++);}
static void hex(uint32_t n,unsigned width){
    while(width--)emit("0123456789ABCDEF"[(n>>(width*4))&15u]);
}
static void packet(const Frame *p){
    emit('@');
    for(unsigned i=0;i<FRAME_BYTES;++i)hex(p->data[i],2);
    hex(frame_crc(p),4);emit('\n');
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
static uint32_t micros(void){
    u32 ms,count;
    do{ms=ticks;count=CVR;}while(ms!=ticks);
    return ms*1000u+(F_CPU/1000u-1u-count)/(F_CPU/1000000u);
}
static int pressed(void){
#if ARM_KEY
    static unsigned prev,stable;
    static uint32_t since;
    unsigned state=!sense(ARM_PIN);
    if(state!=prev){prev=state;since=now_ms();}
    if(stable!=state&&(uint32_t)(now_ms()-since)>=25){stable=state;return stable;}
#endif
    return 0;
}
static void status(int active){
#if INDICATOR
    drive(STATE_PIN,!active);
#else
    (void)active;
#endif
}
static void alarms(uint8_t bits){
#if FAULT_LEDS
    for(unsigned i=0;i<CHANNELS;++i)drive(fault_pin[i],!(bits&(1u<<i)));
#else
    (void)bits;
#endif
}
static void setup(void){
    board_clock();
#if F303
    input(18); /* shared PB2 strap */
#endif
#if ARM_KEY
    input(ARM_PIN);
#endif
#if INDICATOR
    output(STATE_PIN,1);
#endif
#if FAULT_LEDS
    for(unsigned i=0;i<CHANNELS;++i)output(fault_pin[i],1);
#endif
    for(unsigned n=0;n<3;++n)if(clock_pin[n]!=255){
        bus_pin(clock_pin[n]);bus_pin(data_pin[n]);
    }
    uart_init();
    wait_ms(10);
}
static void bad(unsigned n){send("ERR CH");hex(n,2);emit('\n');}
#if ARCHIVE
static void report(const char *text,const Record *r){
    send(text);send(PROFILE " ");hex(r->generation,8);emit(' ');
    hex(FRAMES,4);emit(' ');hex(r->crc,8);emit('\n');
}
static void replay(void){
    Record r={0};
    int present=bus_clear(2)?latest(&r):-1;
    if(present<1){send(present?"ERR MEMORY\n":"ERR EMPTY\n");return;}
    report("REPLAY ",&r);
    uint32_t crc=~0u;
    for(unsigned i=0;i<FRAMES;++i){
        Frame f;
        if(!fram_read(r.slot*SLOT_SIZE+HEADER_SIZE+i*FRAME_BYTES,f.data,FRAME_BYTES)){
            send("ERR MEMORY\n");return;
        }
        crc=extend_crc(crc,f.data,FRAME_BYTES);
        packet(&f);
        if(tx_error)return;
    }
    send(~crc==r.crc?"DONE\n":"ERR CRC\n");
}
#endif

static void run(int armed){
    Window w={0};
#if ARCHIVE
    if(armed&&!bus_clear(2)){send("ERR MEMORY\n");return;}
#endif
    for(unsigned n=0;n<2;++n)if(clock_pin[n]!=255&&!bus_clear(n)){send("ERR BUS\n");return;}
    for(unsigned i=0;i<CHANNELS;++i)if(!probe(i)){bad(i+1);return;}
    alarms(0);status(1);
    send(armed?"ARMED " PROFILE "\n":"LIVE " PROFILE "\n");
    uint32_t start=micros(),next=start,fraction=0;
    for(;;){
        uint32_t now;
        do{
            int c=read_char();
            if(c=='X'||pressed()){send("STOP\n");return;}
            if(c==-2){send("ERR UART\n");return;}
            if(c=='?'){send("BUSY " PROFILE "\n");}
            now=micros();
        }while((int32_t)(now-next)<0);
        Frame f;
        int failed=scan(&f,now-start,w.seq);
        if(failed){bad((unsigned)failed);return;}
        int full=append_frame(&w,&f,armed);
        alarms(w.faults);
        packet(&f);
        if(tx_error)return;
        fraction+=1000000u;
        next+=fraction/RATE;
        fraction%=RATE;
        if((int32_t)(micros()-next)>=0){send("ERR RATE\n");return;}
        if(full){
#if ARCHIVE
            Record r={0};
            send("SAVING\n");
            if(!commit(&w,&r)){send("ERR STORE\n");return;}
            report("SAVED ",&r);
#endif
            return;
        }
    }
}

int main(void){
    setup();
    for(;;){
        int c=read_char();
        if(pressed())c=ARCHIVE?'A':'L';
        if(c=='?')send("WPRAIL 1 " PROFILE "\n");
        else if(c=='X'){alarms(0);send("STOP\n");}
        else if(c=='L'||(ARCHIVE&&c=='A'))run(c=='A');
#if ARCHIVE
        else if(c=='D')replay();
#endif
        else if(c==-2)send("ERR UART\n");
        else if(c>32)send("ERR CMD\n");
        status(0);
        if(tx_error){tx_error=0;send("ERR TX\n");}
    }
}
