/* RM0091 / RM0360 and RM0008. Only ports A & B are used.
 * RX IRQ produces bytes, the foreground consumes. TX goes the other way. */
#define USB 0x40013800u /* USART1 connected to the USB bridge */
#define BASE(p) (0x40004400u+((p)->num-2u)*0x400u)
#define GPIO(p) (PA+((u32)(p)>>4)*0x400u)
#define NYB(p) ((p)&15u)
#define MAX_BURST 32u
#define PC_OUT 2048u
#define PC_IN 256u
#define BARRIER() __asm__ volatile("" ::: "memory")
#if F030
#define BSRR 0x18u
#define IDR 0x10u
#define CTRL(a) REG(a)
#define STATUS(a) REG((a)+0x1cu)
#define RX(a) REG((a)+0x24u)
#define TX(a) REG((a)+0x28u)
#else
#define BSRR 0x10u
#define IDR 8u
#define CTRL(a) REG((a)+12u)
#define STATUS(a) REG(a)
#define RX(a) REG((a)+4u)
#define TX(a) REG((a)+4u)
#endif
static void drive(u32 p,int high){
    if(p!=255)REG(GPIO(p)+BSRR)=BIT(NYB(p)+(high?0:16));
}
static void bits(u32 a,u32 shift,u32 mask,u32 x){
    REG(a)=(REG(a)&~(mask<<shift))|(x<<shift);
}
enum {IN,OUT,AF_OUT,AF_IN};
static void pin(u32 p,u32 dir,u32 af){
    if(p==255)return;
    u32 a=GPIO(p),n=NYB(p),shift=4u*(n&7);
    int input=dir==IN||dir==AF_IN;
#if F030
    bits(a+0x20+(n>=8?4:0),shift,15,af);
    bits(a+8,2*n,3,1);
    bits(a+12,2*n,3,input?1:0);
    bits(a,2*n,3,dir>=AF_OUT?2:dir);
#else
    (void)af;
    if(input)drive(p,1);
    bits(a+(n>=8?4:0),shift,15,input?8:dir==AF_OUT?9:1);
#endif
}
static void output(u32 p,int high){drive(p,high);pin(p,OUT,0);}
static int pressed(void){
#if KEY != 255
    return !(REG(GPIO(KEY)+IDR)&BIT(NYB(KEY)));
#else
    return 0;
#endif
}
static void pins_start(void){
#if F030
    AHB|=BIT(17)|BIT(18);
    (void)AHB;
#else
    APB2|=BIT(0)|BIT(2)|BIT(3);
#endif
    APB2|=BIT(14);
    (void)APB2;
    output(RUN,1);
    pin(KEY,IN,0);
    for(u32 i=0;i<PORTS;i++){
        const Port *p=port+i;
        output(p->en,p->mode==CAN_BUS);
        output(p->led,1);
        output(p->tx,1);
        pin(p->rx,AF_IN,p->af);
        if(p->num)APB1|=BIT(15+p->num);
        else APB1|=BIT(25);
    }
    output(9,1);
    pin(10,AF_IN,1);
}
static void uart_start(u32 a,u32 div,u32 cfg,u32 stop){
    CTRL(a)=0;
#if F030
    REG(a+12)=div;
    REG(a+4)=stop;
    REG(a+0x20)=0x5fu;
    CTRL(a)=cfg|BIT(5)|BIT(3)|BIT(2)|1u;
#else
    REG(a+8)=div;
    REG(a+16)=stop;
    CTRL(a)=cfg|BIT(13)|BIT(5)|BIT(3)|BIT(2);
#endif
}
static volatile u32 errors,pc_errors;
static uint8_t pc_in[PC_IN],pc_out[PC_OUT];
static volatile uint16_t in_head,in_tail,out_head,out_tail;
static void receive(u32 a,u32 status,uint8_t *buf,u32 mask,
                    volatile uint16_t *head,uint16_t tail,volatile u32 *counter){
    uint8_t b=(uint8_t)RX(a);
    if(status&15u){
#if F030
        REG(a+0x20)=status&15;
#endif
        ++*counter;
        return;
    }
    uint16_t h=*head;
    if((uint16_t)(h-tail)>mask){++*counter;return;}
    buf[h&mask]=b;
    BARRIER();
    *head=h+1;
}
static void pc_irq(void){
    u32 s=STATUS(USB);
    if(s&0x2fu)receive(USB,s,pc_in,PC_IN-1,&in_head,in_tail,&pc_errors);
    if((s&BIT(7))&&(CTRL(USB)&BIT(7))){
        uint16_t t=out_tail;
        if(t!=out_head){
            TX(USB)=pc_out[t&(PC_OUT-1)];
            out_tail=++t;
        }
        if(t==out_head)CTRL(USB)&=~BIT(7);
    }
}
static u32 last_activity[PORTS];
static uint8_t lit[PORTS];
static void blink(u32 i){
    last_activity[i]=ticks;
    lit[i]=1;
    drive(port[i].led,0);
}

#if SERIALS
typedef struct {
    uint8_t rx[RX_CAP],tx[MAX_BURST];
    volatile uint16_t head,tail;
    volatile uint8_t pos,size,done;
    volatile u32 since,completed;
} Serial;
static Serial streams[SERIALS];

static void serial_irq(u32 i,u32 k){
    const Port *p=port+i;
    u32 a=BASE(p),s=STATUS(a);
    Serial *r=streams+k;
    if(s&0x2fu){
        if(r->head==r->tail)r->since=ticks;
        receive(a,s,r->rx,RX_CAP-1,&r->head,r->tail,&errors);
    }
    if((s&BIT(7))&&(CTRL(a)&BIT(7))){
        TX(a)=r->tx[r->pos++];
        if(r->pos==r->size)CTRL(a)=(CTRL(a)&~BIT(7))|BIT(6);
    }else if((s&BIT(6))&&(CTRL(a)&BIT(6))){
        CTRL(a)&=~BIT(6);
        if(p->mode==HALF)drive(p->en,0);
        r->completed=ticks;
        r->done=1;
    }
}
static int serial_send(const Port *p,const uint8_t *data,u32 n){
    Serial *r=streams+p->slot;
    if(r->size)return 0;
    for(u32 j=0;j<n;j++)r->tx[j]=data[j];
    r->pos=0;r->done=0;r->size=n;
    if(p->mode==HALF){
        drive(p->en,1);
        /* At least 2 us between active DE and first start bit. */
        for(volatile u32 k=0;k<TARGET_HZ/500000u;k++)__asm__ volatile("nop");
    }
    BARRIER();
    CTRL(BASE(p))|=BIT(7);
    return 1;
}
static void serial_stop(const Port *p){
    /* Switch TX back to static idle, including TTL. Do not leave a queued byte. */
    drive(p->en,0);
    pin(p->tx,OUT,0);
    Serial *r=streams+p->slot;
    if(r->size){
        uart_start(BASE(p),p->div,p->format,p->stop);
        r->size=r->done=0;
        ++tx_error;
    }
}
#endif
