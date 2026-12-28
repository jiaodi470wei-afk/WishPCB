#pragma once
#if ARCHIVE
/* Record two independent slots. A broken bus is not an empty slot. Do
 * not overwrite anything if either slot cannot be read. Reject a record
 * from a different firmware profile even when it has a valid checksum. */
#define SLOT_SIZE (FRAM_BYTES/2u)
#define VALID_MARK 0xa5u
_Static_assert(HEADER_SIZE==48&&PAYLOAD+HEADER_SIZE<=SLOT_SIZE,"FRAM capacity");
typedef struct { unsigned slot; uint32_t generation,crc; } Record;
static uint32_t extend_crc(uint32_t v,const uint8_t *p,unsigned n){
    while(n--){
        v^=*p++;
        for(unsigned i=0;i<8;++i)v=(v>>1)^((v&1u)?0xedb88320u:0);
    }
    return v;
}
static uint32_t checksum(const uint8_t *p,unsigned n){return ~extend_crc(~0u,p,n);}
static int payload_ok(unsigned addr,uint32_t expected){
    uint32_t crc=~0u;
    for(unsigned pos=0;pos<PAYLOAD;){
        uint8_t buf[64];
        unsigned n=PAYLOAD-pos;
        if(n>sizeof(buf))n=sizeof(buf);
        if(!fram_read(addr+HEADER_SIZE+pos,buf,n))return -1;
        crc=extend_crc(crc,buf,n);
        pos+=n;
    }
    return ~crc==expected;
}
static void make_header(uint8_t *h,uint32_t gen,uint32_t crc){
    h[0]=VALID_MARK;h[1]='W';h[2]='R';h[3]='P';
    h[4]=1;h[5]=CHANNELS;set16(h+6,FRAME_BYTES);
    memcpy(h+8,PROFILE,12);
    set32(h+20,gen);set32(h+24,PAYLOAD);
    set16(h+28,PRE);set16(h+30,POST);
    set32(h+32,RATE);set32(h+36,crc);set32(h+40,0);
    set32(h+44,checksum(h,44));
}
static int latest(Record *best){
    int found=0;
    for(unsigned i=0;i<2;++i){
        unsigned addr=i*SLOT_SIZE;
        uint8_t h[HEADER_SIZE],ref[HEADER_SIZE];
        if(!fram_read(addr,h,sizeof(h)))return -1;
        uint32_t gen=get32(h+20),crc=get32(h+36);
        make_header(ref,gen,crc);
        if(memcmp(h,ref,sizeof(h)))continue;
        int ok=payload_ok(addr,crc);
        if(ok<0)return -1;
        if(ok&&(!found||(int32_t)(gen-best->generation)>0)){
            *best=(Record){i,gen,crc};
            found=1;
        }
    }
    return found;
}
static int write_part(unsigned addr,const uint8_t *src,unsigned n){
    while(n){
        unsigned len=n<64?n:64;
        if(!fram_write(addr,src,len))return 0;
        addr+=len;src+=len;n-=len;
    }
    return 1;
}
static int commit(const Window *w,Record *result){
    if(!w->triggered||w->remaining||w->used!=FRAMES||w->next>=FRAMES)return 0;
    Record prev={0};
    int found=latest(&prev);
    if(found<0)return 0;
    unsigned slot=found?1u-prev.slot:0,addr=slot*SLOT_SIZE;
    const uint8_t *start=(const uint8_t*)ring;
    unsigned offset=w->next*FRAME_BYTES,tail=PAYLOAD-offset;
    uint32_t crc=~extend_crc(extend_crc(~0u,start+offset,tail),start,offset);
    uint8_t h[HEADER_SIZE],check[HEADER_SIZE],marker=0;
    make_header(h,prev.generation+1,crc);
    if(!fram_write(addr,&marker,1)||!fram_read(addr,check,1)||check[0]!=0)return 0;
    if(!fram_write(addr+1,h+1,HEADER_SIZE-1))return 0;
    if(!write_part(addr+HEADER_SIZE,start+offset,tail)||
       !write_part(addr+HEADER_SIZE+tail,start,offset))return 0;
    if(!fram_read(addr,check,sizeof(check))||check[0]||
       memcmp(check+1,h+1,HEADER_SIZE-1)||payload_ok(addr,crc)!=1)return 0;
    if(!fram_write(addr,h,1)||!fram_read(addr,check,1)||check[0]!=VALID_MARK)return 0;
    *result=(Record){slot,prev.generation+1,crc};
    return 1;
}
#endif
