/* A5 5A | kind port length | payload | CRC16-CCITT-FALSE little endian */
#define PAYLOAD 38u
#define WIRE (PAYLOAD+7u)
static void store32(uint8_t *d,u32 x){
    for(u32 i=0;i<4;i++){d[i]=x;x>>=8;}
}
#if HAS_CAN
static u32 load32(const uint8_t *b){
    return b[0]|(u32)b[1]<<8|(u32)b[2]<<16|(u32)b[3]<<24;
}
#endif
static uint16_t crc16(const uint8_t *b,u32 n){
    uint16_t c=0xffff;
    while(n--){
        /* nibble reduction of x^16+x^12+x^5+1 */
        u32 t=(c>>8)^*b++;
        t^=t>>4;
        c=(c<<8)^(t<<12)^(t<<5)^t;
    }
    return c;
}
static u32 drops;
static uint16_t sequence;
static uint8_t spare[WIRE];
static uint8_t *begin(void){return spare+5;}
static void send(u32 code,u32 n,u32 sz){
    uint16_t h=out_head;
    /* Reserve room for replies, error reports and TX confirmations. */
    if((uint16_t)(h-out_tail)+sz+7u+(code==0x90?128u:0)>PC_OUT){++drops;return;}
    spare[0]=0xa5;spare[1]=0x5a;spare[2]=code;spare[3]=n;spare[4]=sz;
    uint16_t c=crc16(spare+2,sz+3);
    spare[5+sz]=c;spare[6+sz]=c>>8;
    for(u32 j=0;j<sz+7;j++)pc_out[h++&(PC_OUT-1)]=spare[j];
    BARRIER();
    out_head=h;
    CTRL(USB)|=BIT(7);
}
static void reject(u32 n,u32 why){
    *begin()=why;
    send(0x83,n,1);
}
static void event(u32 i,u32 tx,u32 ms,const uint8_t *data,u32 sz){
    uint8_t *b=begin();
    b[0]=sequence;b[1]=sequence>>8;++sequence;
    store32(b+2,ms);
    for(u32 j=0;j<sz;j++)b[6+j]=data[j];
    send(0x90+tx,i+1,sz+6);
    blink(i);
}
static void command(u32 code,u32 n,const uint8_t *b,u32 sz);
static void unpack(uint8_t next){
    static uint8_t frame[WIRE],len;
    static u32 last;
    if(len&&ticks-last>30u)len=0;
    last=ticks;
    frame[len++]=next;
    while(len){
        if(frame[0]==0xa5&&(len==1||frame[1]==0x5a)){
            if(len<5)return;
            u32 n=frame[4];
            if(n<=PAYLOAD){
                if(len<n+7)return;
                if(crc16(frame+2,n+3)==(uint16_t)(frame[n+5]|frame[n+6]<<8)){
                    command(frame[2],frame[3],frame+5,n);
                    len-=n+7;
                    for(u32 j=0;j<len;j++)frame[j]=frame[j+n+7];
                    continue;
                }
            }
            ++pc_errors;
        }
        --len;
        for(u32 j=0;j<len;j++)frame[j]=frame[j+1];
    }
}
