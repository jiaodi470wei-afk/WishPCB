#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "../src/capture/fw/window.h"

static unsigned trials, matched, timed, wrapped;
static uint32_t rng=37229;
static unsigned next(void){rng^=rng<<13;rng^=rng>>17;rng^=rng<<5;return rng;}
static uint8_t input[280000];
static uint8_t ring[40960];

// Independent, chronological oracle. No modulo ring indexing, cursor
// tracking or incremental state from the implementation under test.
static int expected(Trigger t,unsigned pre,unsigned timeout){
    for(unsigned i=pre;i<pre+timeout;i++){
        if((input[i]&t.mask)!=t.value)continue;
        if(t.edge&&(i==0||((input[i]^input[i-1])&t.edge)==0))continue;
        return (int)i;
    }
    return -1;
}
static void test(Trigger t,unsigned pre,unsigned post,unsigned timeout,unsigned ring_size,unsigned limit){
    unsigned n=0;
    Window w={0};
    const int reference=expected(t,pre,timeout);
    int s=PENDING;
    while(s==PENDING){
        unsigned count=1+next()%limit;
        assert(n+count<sizeof(input));
        for(unsigned k=0;k<count;k++,n++)ring[n%ring_size]=input[n];
        s=advance_window(&w,t,ring,ring_size,n,pre,post,timeout);
    }
    trials++;
    if(reference<0){
        assert(s==TIMED_OUT);
        timed++;
        return;
    }
    assert(s==MATCHED);
    assert(w.cursor==(unsigned)reference && w.first+pre==w.cursor && w.end==w.cursor+post+1);
    if(w.first>ring_size||w.end%ring_size<w.first%ring_size)wrapped++;
    for(unsigned j=0;j<=pre+post;j++)assert(ring[(w.first+j)%ring_size]==input[(unsigned)reference-pre+j]);
    matched++;
}

int main(void){
    Trigger t={0};
    assert(decode_trigger("A010101",7,255,&t)&&t.edge==1);
    assert(decode_trigger("A800080",7,255,&t)&&t.edge==128);
    assert(decode_trigger("A030200",7,3,&t)&&!t.edge&&t.mask==3&&t.value==2);
    assert(!decode_trigger("A000100",7,255,&t));
    assert(!decode_trigger("A030103",7,255,&t));
    assert(!decode_trigger("A040404",7,3,&t));
    assert(!decode_trigger("A0G0000",7,255,&t));
    assert(!decode_trigger("A0",2,255,&t));
    uint32_t crc=0xffffffffu;
    for(const char *s="123456789";*s;s++)crc=crc_byte(crc,(uint8_t)*s);
    assert((crc^0xffffffffu)==0xcbf43926u);
    const unsigned depth=4096,ring_size=9472;
    for(unsigned bit=1;bit<=128;bit<<=1){
        for(unsigned falling=0;falling<2;falling++){
            Trigger edge={bit,falling?0:bit,bit};
            for(int j=-2;j<=2;j++){
                memset(input,(int)(bit^edge.value),sizeof(input));
                memset(input+ring_size*4+j,(int)edge.value,sizeof(input)-ring_size*4-j);
                test(edge,depth,depth,50000,ring_size,128);
            }
            memset(input,(int)edge.value,sizeof(input));
            test(edge,depth,depth,50000,ring_size,128);
            memset(input,bit^edge.value,depth);
            test(edge,depth,depth,50000,ring_size,128);
        }
    }
    // DMA wrap, both polarities and the last allowed point at full depth.
    const unsigned deep=16384,large=34048;
    for(unsigned bit=1;bit<=128;bit<<=1){
        for(unsigned falling=0;falling<2;falling++){
            Trigger edge={bit,falling?0:bit,bit};
            for(int offset=-3;offset<=3;offset++){
                const unsigned position=5*large+offset;
                memset(input,(int)(bit^edge.value),position);
                memset(input+position,(int)edge.value,sizeof(input)-position);
                test(edge,deep,deep,position-deep+1,large,128);
                test(edge,deep,deep,position-deep,large,128);
            }
        }
    }
    for(unsigned k=0;k<4096;k++){
        unsigned pre=k%13?next()%190:0,post=k%17?next()%190:0;
        unsigned mask=k%4?1u<<(next()%8):(next()&255u);
        Trigger cfg={mask,mask&next(),(k%4==0||k%3==0)?0:mask};
        for(unsigned i=0;i<3000;i++)input[i]=next();
        test(cfg,pre,post,2450,pre+post+80,1+next()%55);
    }
    // Last sample inside/outside the trigger deadline.
    memset(input,0,sizeof(input));input[4096+18000-1]=1;
    test((Trigger){1,1,1},4096,4096,18000,9472,128);
    test((Trigger){1,1,1},4096,4096,17999,9472,128);
    test((Trigger){0,0,0},0,2048,3000,4096,128);
    Window w={0};
    assert(advance_window(&w,(Trigger){1,1,1},ring,256,257,80,80,1000)==OVERWRITE);
    w=(Window){.first=0,.end=200,.cursor=100};
    assert(advance_window(&w,t,ring,256,257,50,50,1000)==OVERWRITE);
    printf("{\"windows\":%u,\"matched\":%u,\"timeouts\":%u,\"wraps\":%u}\n",trials,matched,timed,wrapped);
}
