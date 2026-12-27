/* Circular temperature log. Requires an explicitly enabled build and a
 * dedicated EEPROM. Uses only complete, read-back-verified 16-byte writes.
 * Bytes 0:1 'WT', 2 version, 3 flags, 4:7 sequence LE, 8:11 uptime seconds
 * LE, 12:13 TMP75 register MSB first, 14:15 CRC-16/CCITT-FALSE LE. */
#pragma once
#define LOG_SLOTS (EEPROM_BYTES/16u)
_Static_assert(LOG_SLOTS>=2 && (LOG_SLOTS&(LOG_SLOTS-1u))==0,"Power-of-two ring");
volatile u32 log_ready,log_next,log_writes,log_errors;

static u32 record_crc(const unsigned char *p){
    u32 crc=0xffffu;
    for(int n=0;n<14;n++){
        crc^=(u32)p[n]<<8;
        for(int j=0;j<8;j++)crc=((crc<<1)^((crc&0x8000u)?0x1021u:0u))&0xffffu;
    }
    return crc;
}
static void put32(unsigned char *p,u32 value){
    for(int i=0;i<4;i++){p[i]=(unsigned char)value;value>>=8;}
}
static u32 get32(const unsigned char *p){
    return (u32)p[0]|((u32)p[1]<<8)|((u32)p[2]<<16)|((u32)p[3]<<24);
}
static int log_scan(void){
    unsigned char block[64];
    u32 found=0,latest=0;
    log_ready=0;
    for(u32 address=0;address<EEPROM_BYTES;address+=sizeof block){
        if(!eeprom_read(address,block,sizeof block))return 0;
        for(u32 j=0;j<sizeof block;j+=16){
            const unsigned char *p=block+j;
            int blank=1;
            for(int n=0;n<16;n++)if(p[n]!=0xffu)blank=0;
            if(blank)continue;
            /* Do not overwrite unknown formats. A torn record with a valid
             * format header but bad checksum is skipped, never counted. */
            if(p[0]!='W'||p[1]!='T'||p[2]!=1||p[3]!=0)return 0;
            if(record_crc(p)!=((u32)p[14]|((u32)p[15]<<8)))continue;
            u32 seq=get32(p+4);
            if((seq&(LOG_SLOTS-1u))*16u!=address+j)return 0;
            if(!found||(int)(seq-latest)>0){latest=seq;found=1;}
        }
    }
    log_next=found?latest+1u:0;
    log_ready=1;
    return 1;
}
static int log_append(u32 seconds,const unsigned char *temp){
    if(!log_ready)return 0;
    const u32 seq=log_next,address=(seq&(LOG_SLOTS-1u))*16u;
    unsigned char p[16],verify[16];
    p[0]='W';p[1]='T';p[2]=1;p[3]=0;
    put32(p+4,seq);put32(p+8,seconds);
    p[12]=temp[0];p[13]=temp[1];
    u32 crc=record_crc(p);
    p[14]=(unsigned char)crc;p[15]=(unsigned char)(crc>>8);
    int ok=eeprom_write16(address,p)&&eeprom_read(address,verify,16);
    for(int i=0;i<16&&ok;i++)if(p[i]!=verify[i])ok=0;
    if(!ok){log_ready=0;log_errors++;return 0;}
    log_next=seq+1u;
    log_writes++;
    return 1;
}
