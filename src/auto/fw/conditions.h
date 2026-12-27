#pragma once
#include "logic.h"

/* Independent, stateful environmental thresholds. Units are tenths.
 * An absent measurement never proves that a latched source has recovered.
 * The caller reports the missing channel using VALID and FAULT. */
typedef struct {
    uint8_t mask, low, strict;
    int32_t trip, release;
} condition_t;

static inline uint8_t conditions_update(const sample_t *v,uint8_t prior,uint8_t *muted) {
    static const condition_t rules[]=ENV_RULES;
    uint8_t active=prior;
    for(uint8_t i=0;i<sizeof rules/sizeof rules[0];++i){
        const condition_t *r=&rules[i];
        if(!(v->valid & r->mask))continue;
        int32_t x;
        if(r->mask==TEMP_OK)x=v->t;
        else if(r->mask==RH_OK)x=v->rh;
        else x=v->lx;
        if(threshold(x,r->trip,r->release,r->low,r->strict,prior & r->mask))active|=r->mask;
        else active&=(uint8_t)~r->mask;
    }
    /* Acknowledgement applies only to alarms active at the time of the keypress. */
    if(!active||(active & (uint8_t)~prior))*muted=0;
    return active;
}
