/* Host harness for the exact generated converter, ring and FRAM code.
 * These doubles are I2C device registers and byte storage, not analog models. */
#include <stdio.h>
#include <stdint.h>
#include <assert.h>
#include <string.h>
#include "board.h"

static unsigned started,waiting,fail_channel;
static int not_ready,make_fault;
static uint16_t shadow[CHANNELS],expected[CHANNELS][2];

static void wait_us(unsigned delay){
    assert(delay==SETTLE_US&&started==CHANNELS);
    waiting=1;
}
static int chip_write(unsigned i,uint8_t reg,uint16_t word){
    assert(reg==0&&i<CHANNELS);
    if(i+1==fail_channel)return 0;
    shadow[i]=word;
    if((word&7)==3){
        assert(started==i);
        started++;
    }
    return 1;
}
static int chip_read(unsigned i,uint8_t reg,uint16_t *word){
    if(i+1==fail_channel)return 0;
    if(reg==0xfe){*word=0x5449;return 1;}
    if(reg==0xff){*word=0x2261;return 1;}
    if(reg==0){*word=shadow[i];return 1;}
    assert(started==CHANNELS&&waiting);
    if(reg==6){assert(chips[i].fine);*word=not_ready?0:8;return 1;}
    if(reg==2){
        uint16_t x=(uint16_t)((chips[i].uv_limit+chips[i].bus_uv-1)/chips[i].bus_uv);
        if(make_fault&&i==0)x--;
        expected[i][1]=x;
        *word=chips[i].fine?x:(uint16_t)((x<<3)|(not_ready?0:2));
        return 1;
    }
    assert(reg==1);
    int16_t limit=(int16_t)((chips[i].oc_limit+chips[i].raw_nv-1)/chips[i].raw_nv);
    *word=make_fault&&i==CHANNELS-1?(uint16_t)limit:(uint16_t)(i==0?-1:limit-1);
    expected[i][0]=*word;
    return 1;
}
#include "window.h"

#if ARCHIVE
static uint8_t media[FRAM_BYTES],backup[FRAM_BYTES];
static unsigned allowed,written;
static int read_error;
static int fram_write(uint16_t pos,const uint8_t *p,unsigned length){
    assert(length>0&&length<=64&&pos+length<=FRAM_BYTES);
    while(length--){
        if(written>=allowed)return 0;
        media[pos++]=*p++;
        written++;
    }
    return 1;
}
static int fram_read(uint16_t pos,uint8_t *p,unsigned length){
    assert(pos+length<=FRAM_BYTES);
    if(read_error)return 0;
    memcpy(p,media+pos,length);return 1;
}
#include "store.h"
#endif
static void examine(void){
    Frame f;
    for(unsigned i=0;i<CHANNELS;++i)assert(probe(i));
    started=0;not_ready=1;
    assert(scan(&f,0,0)==1);
    not_ready=0;fail_channel=CHANNELS;started=0;
    assert(scan(&f,0,0)==CHANNELS);
    fail_channel=0;
    for(int trip=0;trip<2;++trip){
        make_fault=trip;started=waiting=0;
        assert(scan(&f,UINT32_MAX-1,65535)==0);
        assert(get32(f.data)==UINT32_MAX-1&&get16(f.data+4)==65535);
        assert(f.data[6]==trip&&f.data[7]==(trip<<(CHANNELS-1)));
        for(unsigned i=0;i<CHANNELS;++i){
            assert(get16(f.data+8+4*i)==expected[i][0]);
            assert(get16(f.data+10+4*i)==expected[i][1]);
        }
    }
    Window w={0};
    for(unsigned n=0;n<3*FRAMES;++n)assert(!append_frame(&w,&f,0));
    assert(!w.triggered&&w.used==FRAMES);
}
#if ARCHIVE
static Window fill(uint32_t origin){
    Window w={0};
    unsigned trig=PRE+2*FRAMES+7;
    for(unsigned n=0;n<=trig+POST;n++){
        Frame f={0};
        set32(f.data,origin+n*(1000000/RATE));
        set16(f.data+4,(uint16_t)(65530+n));
        f.data[6]=n==trig||n+1<=PRE;
        assert(append_frame(&w,&f,1)==(n==trig+POST));
        assert(w.triggered==(n>=trig));
    }
    assert(w.used==FRAMES&&!w.remaining);
    for(unsigned i=0;i<FRAMES;++i){
        const Frame *f=&ring[(w.next+i)%FRAMES];
        assert(f->data[6]==(i==PRE));
        assert(get16(f->data+4)==(uint16_t)(65530+trig-PRE+i));
    }
    return w;
}
static void cuts(void){
    Record r={0};
    assert(checksum((const uint8_t*)"123456789",9)==0xcbf43926);
    memset(media,255,sizeof(media));
    assert(!latest(&r));
    allowed=UINT32_MAX;
    Window a=fill(0),partial=a;
    partial.used--;
    assert(!commit(&partial,&r)&&!written);
    assert(commit(&a,&r)&&r.generation==1&&r.slot==0);
    Window b=fill(300);
    assert(commit(&b,&r)&&r.generation==2&&r.slot==1);
    assert(latest(&r)==1&&r.generation==2);
    uint32_t old_crc=r.crc;
    memcpy(backup,media,sizeof(media));
    media[SLOT_SIZE+HEADER_SIZE+PAYLOAD/2]^=1;
    assert(latest(&r)==1&&r.generation==1);
    media[20]^=1;
    assert(latest(&r)==0);
    memcpy(media,backup,sizeof(media));
    Window c=fill(800);
    read_error=1;written=0;
    assert(!commit(&c,&r)&&!written);
    read_error=0;
    unsigned bytes=PAYLOAD+HEADER_SIZE+1;
    for(unsigned cut=0;cut<=bytes;cut++){
        memcpy(media,backup,sizeof(media));
        allowed=cut;written=0;
        int ok=commit(&c,&r);
        assert(ok==(cut==bytes)&&written==cut);
        assert(!memcmp(media+SLOT_SIZE,backup+SLOT_SIZE,SLOT_SIZE));
        assert(latest(&r)==1);
        if(!ok)assert(r.generation==2&&r.slot==1&&r.crc==old_crc);
        else assert(r.generation==3&&r.slot==0&&r.crc!=old_crc);
    }
    assert(media[HEADER_SIZE+PRE*FRAME_BYTES+6]==1);
    for(unsigned i=0;i<FRAMES;++i)assert(!memcmp(media+HEADER_SIZE+i*FRAME_BYTES,
        ring[(c.next+i)%FRAMES].data,FRAME_BYTES));
    /* Sequence number rollover leaves slot zero newest. */
    make_header(media,0,r.crc);
    make_header(media+SLOT_SIZE,UINT32_MAX,old_crc);
    assert(latest(&r)==1&&r.slot==0&&r.generation==0);
    fprintf(stderr,"cuts=%u slot=%u frames=%u\n",bytes,SLOT_SIZE,FRAMES);
}
#endif
int main(void){
    examine();
    unsigned count=ARCHIVE?FRAMES:RATE*2+1;
    for(unsigned n=0;n<count;++n){
        Frame f;
        started=waiting=0;make_fault=n==(ARCHIVE?PRE:count/2);
        assert(scan(&f,((uint32_t)n*1000000u)/RATE,(uint16_t)n)==0);
        printf("@");
        for(unsigned i=0;i<FRAME_BYTES;++i)printf("%02X",f.data[i]);
        printf("%04X\n",frame_crc(&f));
    }
#if ARCHIVE
    cuts();
#endif
    return 0;
}
