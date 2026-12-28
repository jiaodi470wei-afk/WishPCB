#if HAS_CAN
/* bxCAN, one transmit mailbox, FIFO0, one 32-bit mask filter.
 * All data/remote formats can be observed. Transmit data frames only. */
#define BX 0x40006400u
#define CANREG(x) REG(BX+(x))
#define MCR CANREG(0)
#define MSR CANREG(4)
#define TSR CANREG(8)
#define RF0R CANREG(12)
#define ESR CANREG(0x18)
#define CAN_Q 32u
typedef struct {
    u32 stamp;
    uint8_t size,data[13];
} Frame;
static Frame fifo[CAN_Q],pending;
static volatile uint8_t can_head,can_tail;
/* 0 idle, 1 TX requested, 2 cancellation requested but not confirmed. */
static uint8_t can_busy,can_fault,can_sync;
static u32 can_mark;
/* Avoid blocking every other port on a bus held dominant. The tick bound
 * applies to each transition. Keep a finite poll bound if SysTick stalls. */
static int can_ack(u32 mask,u32 value){
    u32 start=ticks;
    for(u32 left=8192;left;--left){
        if((MSR&mask)==value)return 1;
        if(ticks-start>=2u)return 0;
    }
    return 0;
}
static int can_online(void){
    return !(MSR&3u)&&!(ESR&BIT(2))&&(TSR&BIT(26));
}
static int can_mode(int enabled){
    can_sync=0;
    can_mark=ticks;
    drive(port[CAN_INDEX].en,1);
    CANREG(0x14)=0;
    TSR=BIT(7); /* abort mailbox 0 */
    /* NART, INRQ. Software must observe bus-off and revoke before recovery.
     * Automatic bus-off management could return to active mode unnoticed. */
    MCR=BIT(4)|BIT(0);
    if(!can_ack(3,1)||!(TSR&BIT(26)))return 0;
    CANREG(0x1c)=CAN_BTR|(enabled?0:BIT(31));
    CANREG(0x200)|=1;
    CANREG(0x21c)=0;
    CANREG(0x204)=0;
    CANREG(0x20c)=1;
    CANREG(0x214)=0;
    CANREG(0x240)=CANREG(0x244)=0;
    CANREG(0x21c)=1;
    CANREG(0x200)&=~1u;
    TSR=1;
    MCR&=~1u;
    /* Wait for 11 recessive bits. Stay silent if the line is stuck. */
    if(!can_ack(3,0)||!can_online()){
        /* Never allow a pending transition to activate the bus later.
         * A silent controller can finish synchronizing on its own. */
        if(enabled)MCR|=1;
        else can_sync=1;
        can_mark=ticks;
        return 0;
    }
    CANREG(0x14)=BIT(1);
    if(enabled)drive(port[CAN_INDEX].en,0);
    return 1;
}
/* Foreground only, and only after revocation. Re-entering initialization
 * during the 128 x 11 recessive bits would interrupt bus-off recovery. */
static int can_recover(void){
    if(!can_sync)return ticks-can_mark>=250u&&can_mode(0);
    if(ticks==can_mark)return 0;
    can_mark=ticks;
    if(!can_online())return 0;
    can_sync=0;
    CANREG(0x14)=BIT(1);
    return 1;
}
static void can_irq(void){
    u32 f=RF0R;
    if(f&BIT(4)){++errors;RF0R=BIT(4);}
    if(!(f&3u))return;
    uint8_t h=can_head;
    if((uint8_t)(h-can_tail)<CAN_Q){
        Frame *v=fifo+(h&(CAN_Q-1));
        u32 ir=CANREG(0x1b0),dlc=CANREG(0x1b4)&15u;
        u32 id=(ir&4u)?(ir>>3)|BIT(31):ir>>21;
        u32 lo=CANREG(0x1b8),hi=CANREG(0x1bc);
        v->stamp=ticks;
        if(ir&2u)id|=BIT(30);
        if(dlc>8)dlc=8;
        store32(v->data,id);
        v->data[4]=dlc;
        store32(v->data+5,lo);store32(v->data+9,hi);
        v->size=(ir&2u)?5:5+dlc;
        BARRIER();
        can_head=h+1;
    }else ++errors;
    RF0R=BIT(5);
}
/* ABRQ is a request. Hardware can complete a successful transmission
 * even after the request. Only RQCP makes TXOK final. Never retry here. */
static void can_result(u32 tsr){
    if(tsr&1u){
        if(tsr&2u)event(CAN_INDEX,1,ticks,pending.data,pending.size);
        else {++tx_error;reject(CAN_INDEX+1,5);}
        TSR=1;
    }else{
        ++tx_error;
        reject(CAN_INDEX+1,7); /* outcome unknown */
    }
    can_busy=0;
}
static int can_valid(const uint8_t *data,u32 n){
    if(n<5||n>13||data[4]!=n-5)return 0;
    u32 id=load32(data);
    return (id&BIT(31))?!(id&0x60000000u):id<=0x7ff;
}
static int can_send(const uint8_t *data,u32 n){
    if(can_fault||can_busy||!(TSR&BIT(26))||(ESR&4))return 0;
    for(u32 j=0;j<13;j++)pending.data[j]=j<n?data[j]:0;
    pending.stamp=ticks;pending.size=n;
    u32 id=load32(data);
    TSR=1;
    CANREG(0x184)=data[4];
    CANREG(0x188)=load32(pending.data+5);
    CANREG(0x18c)=load32(pending.data+9);
    CANREG(0x180)=((id&BIT(31))?(id<<3)|4u:id<<21)|1u;
    can_busy=1;
    return 1;
}
#endif
