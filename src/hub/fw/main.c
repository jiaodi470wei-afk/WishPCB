#include <stdint.h>
#include "board.h"
#include "stm32-clock.h"
#include "driver.h"
#include "packet.h"
#include "can.h"
#include "vectors.h"

/* STM32F030/F072/F103. Monitor the running crystal via CSS (NMI is
 * already bound to fault/reset). Run IWDG on LSI, independently of HCLK.
 * Reload only after a full foreground pass with an advancing SysTick.
 * PR=1, RLR=749: 6000 LSI cycles, nominal bounds 100..200 ms. */
#define WATCHDOG 0x40003000u
static void protect(void){
#if USE_HSE
    CR|=BIT(19);
    if((CR&(BIT(19)|BIT(17)))!=(BIT(19)|BIT(17)))fault();
#endif
    REG(WATCHDOG)=0xcccc;
    REG(WATCHDOG)=0x5555;
    REG(WATCHDOG+4u)=1;
    REG(WATCHDOG+8u)=749;
    if(!wait_bits(&REG(WATCHDOG+12u),3,0))fault();
    REG(WATCHDOG)=0xaaaa;
}
static uint8_t linked,armed,permit,released;
static u32 last_ping,enabled_at,pressed_at;
static int ready(void){return armed&&(ticks-enabled_at>=12);}
static void report(void){
    uint8_t *p=begin();
    p[0]=armed|(permit<<1)|(ready()<<2)|(linked<<3);
    p[1]=0;
#if HAS_CAN
    p[0]|=can_fault<<4;
    p[1]=ESR&0x77;
#endif
    store32(p+2,ticks);
    store32(p+6,errors);
    store32(p+10,pc_errors);
    store32(p+14,drops);
    store32(p+18,tx_error);
    send(0x82,0,22);
}
static void quiet(void){
    permit=0;
    if(!armed)return;
    armed=0;
    for(u32 i=0;i<PORTS;i++){
        const Port *p=port+i;
        if(p->mode==CAN_BUS)drive(p->en,1);
#if SERIALS
        else serial_stop(p);
#endif
    }
#if HAS_CAN
    if(can_busy)can_result(TSR);
    can_fault=!can_mode(0);
#endif
}
static int allow(void){
#if HAS_CAN
    if(can_fault||!can_mode(1)){
        can_fault=1;permit=0;
        return 0;
    }
    can_fault=0;
#endif
#if SERIALS
    for(u32 i=0;i<PORTS;i++){
        const Port *p=port+i;
        if(!p->num)continue;
        pin(p->tx,AF_OUT,p->af);
        if(p->mode!=HALF)drive(p->en,1);
    }
#endif
    armed=1;permit=0;enabled_at=ticks;
    return 1;
}
static int code_ok(const uint8_t *data,u32 n){
    if(n!=12)return 0;
    for(u32 j=0;j<12;j++)if(data[j]!=MATCH_CODE[j])return 0;
    return 1;
}
static void command(u32 code,u32 n,const uint8_t *data,u32 size){
    if(code==1&&!n&&!size){
        quiet();linked=0;released=0;
        for(u32 k=0;k<12;k++)begin()[k]=MATCH_CODE[k];
        send(0x81,0,12);
        report();
        return;
    }
    if(code==4&&!n&&!size){quiet();report();return;}
    if((code==2||code==3)&&!n){
        if(!code_ok(data,size)){quiet();linked=0;reject(0,1);return;}
        if(code==2){
            last_ping=ticks;
            linked=1;
        }else if(!linked||ticks-last_ping>=IDLE_MS||armed||(KEY!=255&&!permit)){
            reject(0,2);
        }else if(!allow())reject(0,6);
        report();
        return;
    }
    if(code!=5||!n||n>PORTS){reject(0,3);return;}
    if(!ready()||ticks-last_ping>=IDLE_MS){reject(n,2);return;}
    const Port *p=port+n-1;
    if(p->mode==CAN_BUS){
#if HAS_CAN
        if(!can_valid(data,size))reject(n,3);
        else if(!can_send(data,size))reject(n,4);
#endif
    }else{
#if SERIALS
        if(!size||size>MAX_BURST)reject(n,3);
        else if(!serial_send(p,data,size))reject(n,4);
#endif
    }
}
static void service_key(void){
    static uint8_t raw,stable;
    static u32 change;
    if(linked&&ticks-last_ping>=IDLE_MS){
        linked=0;
        quiet();
        report();
    }
    if(permit&&ticks-pressed_at>=5000){permit=0;report();}
    int down=pressed();
    if(down!=raw){raw=down;change=ticks;}
    if(ticks-change>=25){
        if(!raw)released=1;
        if(stable!=raw){
            stable=raw;
            if(stable&&released){
                if(armed)quiet();
                else if(linked
#if HAS_CAN
                        &&!can_fault
#endif
                ){permit=1;pressed_at=ticks;}
                released=0;
                report();
            }
        }
    }
}
#if SERIALS
static void serial_loop(u32 i,Serial *r){
    if(r->done){
        BARRIER();
        event(i,1,r->completed,r->tx,r->size);
        r->done=0;r->size=0;
    }
    uint16_t t=r->tail,n=r->head-t;
    if(!n||(n<MAX_BURST&&ticks-r->since<3))return;
    if(n>MAX_BURST)n=MAX_BURST;
    uint8_t data[MAX_BURST];
    BARRIER();
    for(u32 j=0;j<n;j++)data[j]=r->rx[(t+j)&(RX_CAP-1)];
    r->tail=t+n;
    event(i,0,ticks,data,n);
}
#endif
#if HAS_CAN
static void can_loop(void){
    if(armed&&(ESR&BIT(2))){
        quiet();
        reject(CAN_INDEX+1,6);
        report();
    }
    if(!armed&&can_fault&&can_recover()){
        can_fault=0;permit=0;released=0;
        report();
    }
    if(can_busy){
        /* Read time first. If completion and SysTick land together, do
         * not apply the new deadline to a pre-tick mailbox snapshot. */
        u32 now=ticks;
        u32 tsr=TSR;
        if(tsr&1u)can_result(tsr);
        else if(can_busy==1&&now-pending.stamp>=100u){
            TSR=BIT(7);can_busy=2;pending.stamp=ticks;
        }else if(can_busy==2&&now-pending.stamp>=10u){
            quiet(); /* still pending: signal uncertainty and disarm */
            report();
        }
    }
    uint8_t t=can_tail;
    if(t!=can_head){
        BARRIER();
        Frame *v=fifo+(t&(CAN_Q-1));
        event(CAN_INDEX,0,v->stamp,v->data,v->size);
        can_tail=t+1;
    }
}
#endif
void _start(void){
    u32 *from=&_sidata;
    for(u32 *d=&_sdata;d<&_edata;)*d++=*from++;
    for(u32 *d=&_sbss;d<&_ebss;)*d++=0;
    sys_hz=clocks();
    if(!clock_ok)for(;;)__asm__ volatile("nop");
    protect();
    pins_start();
    RVR=TARGET_HZ/1000-1;CVR=0;CSR=7;
    uart_start(USB,HOST_DIV,0,0);
    pin(9,AF_OUT,1);
#if SERIALS
    for(u32 i=0;i<PORTS;i++){
        const Port *p=port+i;
        if(p->num)uart_start(BASE(p),p->div,p->format,p->stop);
    }
#endif
#if HAS_CAN
    pin(port[CAN_INDEX].tx,AF_OUT,port[CAN_INDEX].af);
    can_fault=!can_mode(0);
#endif
    start_interrupts();
    u32 last=0;
    for(;;){
        service_key();
        if(in_head!=in_tail){
            uint16_t t=in_tail;
            BARRIER();
            unpack(pc_in[t&(PC_IN-1)]);
            in_tail=t+1;
        }
#if HAS_CAN
        can_loop();
#endif
        for(u32 i=0;i<PORTS;i++){
#if SERIALS
            if(port[i].num)serial_loop(i,streams+port[i].slot);
#endif
            if(lit[i]&&ticks-last_activity[i]>=40){drive(port[i].led,1);lit[i]=0;}
        }
        if(last!=ticks){
            last=ticks;
            drive(RUN,!armed&&(last&1023u)>=80u);
            REG(WATCHDOG)=0xaaaa;
        }
    }
}
