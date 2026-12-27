#include "board.h"
#include "scenes.h"
#include "control.h"
#include "ports.h"

static Panel surface;
static uint32_t last_snapshot;
static uint8_t io_error,request_snapshot;
static uint32_t initialized_keys;
static void initialise(void){
    const Features *f=&config;
    for(unsigned i=0;i<(unsigned)f->keys+f->contacts+f->scenes;i++)endpoint(button_pin[i],1,1);
    for(unsigned i=0;i<f->lights;i++)endpoint(light_pin[i],0,1);
    for(unsigned i=0;i<f->knobs&&f->pickup;i++)endpoint(pick_pin[i],0,1);
    for(unsigned i=0;i<f->scenes;i++)endpoint(scene_pin[i],0,1);
    for(unsigned i=0;i<f->logic;i++)endpoint(logic_pin[i],0,0);
#if LOCAL_BUS
    bus_ready();
#endif
    ports_start();
#if ADC_COUNT
    if(!adc_begin())fault();
#endif
}

static void run_scene(unsigned i,int action,uint32_t now){
    if(action==IDLE)return;
    const int ok=scene_io(&surface,&config,i,action,load_page,store_page);
    surface.indicated=now;
    surface.error=(uint8_t)!ok;
    surface.scene=(uint8_t)(i+1u);
    request_snapshot=1;
    if(!ok)bus_ready();
}
static void scan_inputs(uint32_t now,int first){
    const Features *f=&config;
    Panel *p=&surface;
    io_error=0;
    if(expire_commands(p,f,now))request_snapshot=1;
    expire_pulses(p,f,now);
#if ADC_COUNT
    uint32_t prev=state_bits(f,p);
    for(unsigned i=0;i<channels(f);++i){
        const uint16_t v=adc_read(analog_channel[i]);
        if(v>4095u){io_error|=1;p->valid_inputs&=(uint16_t)~BIT(i);continue;}
        sample(p,f,i,v,first);
    }
    if(!first&&f->window)p->toggle_edges|=prev^state_bits(f,p);
#else
    (void)first;
#endif
    for(unsigned i=0;i<expander_count;i++)if(!expand_inputs(i))io_error|=2;
    const unsigned normal=f->keys+f->contacts;
    for(unsigned i=0;i<normal+f->scenes;i++){
        const uint8_t pin=button_pin[i];
        Button *b=&p->buttons[i];
        if(pin>=48u&&!online[bank_id(pin)]){
            b->since=now;
            if(i<f->keys&&(f->mode==MOMENTARY||f->mode==PULSE)){
                const uint16_t bit=(uint16_t)BIT(i);
                if(p->target.toggles&bit)p->toggle_edges|=bit;
                p->target.toggles&=(uint16_t)~bit;
            }
            /* An unavailable input cannot be treated as a closed
               contact. Silence any held note without storing a scene. */
            if(i>=f->keys&&i<normal)press(p,f,i,-1,now);
            initialized_keys&=~BIT(i);
            continue;
        }
        const uint8_t active=(uint8_t)low(pin);
        if(first||!(initialized_keys&BIT(i))){
            initialized_keys|=BIT(i);
            b->candidate=b->stable=active;b->since=now;
            if(i>=f->keys&&i<normal&&(!f->notes||!active))press(p,f,i,active?1:-1,now);
            if(first)p->toggle_edges=0;
            if(i>=normal&&active)p->fired|=(uint8_t)(1u<<(i-normal));
            continue;
        }
        int edge=button_update(b,active,now);
        if(i<normal)press(p,f,i,edge,now);
        else run_scene(i-normal,gesture(p,f,i-normal,edge,b->stable,now),now);
    }
}

static void update_outputs(uint32_t now){
    const Features *f=&config;
    const Panel *p=&surface;
    uint32_t value=state_bits(f,p);
    for(unsigned i=0;i<f->lights;i++)signal_level(light_pin[i],!(value&BIT(i)));
    const uint32_t outputs=output_bits(f,p);
    for(unsigned i=0;i<f->logic;i++)signal_level(logic_pin[i],!!(outputs&BIT(i)));
    for(unsigned i=0;i<f->knobs&&f->pickup;i++)signal_level(pick_pin[i],!(p->pickup&BIT(i)));
    for(unsigned i=0;i<f->scenes;i++){
        uint32_t elapsed=(uint32_t)(now-p->indicated);
        int lit=p->scene==i+1u&&(!p->error||(elapsed<1400u&&elapsed%220u<110u));
        signal_level(scene_pin[i],!lit);
    }
    for(unsigned i=0;i<expander_count;i++)if(!expand_outputs(i))io_error|=2;
    if(!set_voltages(&p->target,f->analog_out))io_error|=4;
    if(io_error&6u)bus_ready();
}

#if SERIAL_CONSOLE
static void send_text(const char *s){while(*s)serial_output(US1,(uint8_t)*s++);}
static void decimal(uint32_t value){
    char digits[11];unsigned i=0;
    do{digits[i++]=(char)('0'+value%10u);value/=10u;}while(value);
    while(i)serial_output(US1,(uint8_t)digits[--i]);
}
static void field_value(uint32_t v){serial_output(US1,',');decimal(v);}
static void publish(uint32_t now){
    send_text("WB,");decimal(now);
    field_value(state_bits(&config,&surface));
    field_value(surface.pickup);
    field_value(surface.scene);
    field_value(io_error|(surface.error?8u:0u)|(tx_error?16u:0u)|(surface.expired?64u:0u));
    for(unsigned i=0;i<channels(&config);++i)field_value(surface.physical[i]);
    for(unsigned i=0;i<setpoint_count;++i)field_value(surface.target.value[i]);
    if(config.independent)field_value(output_bits(&config,&surface));
    send_text("\r\n");
}
#endif
static void poll_commands(void){
#if HOST_LINK
#if SERIAL_CONSOLE
    static Line line;
#else
    static Midi parser;
#endif
    /* Bounded budget: continuous host traffic may not starve scanning. */
    for(unsigned n=0;n<128;n++){
        if(lost_rx){
            read_at=write_at;
#if SERIAL_CONSOLE
            line.used=0;line.drop=1;
#else
            parser=(Midi){0};
#endif
            lost_rx=0;
            io_error|=32u;
            request_snapshot=1;
            break;
        }
        if(write_at==read_at)break;
        uint8_t byte=incoming[read_at];
        read_at=(read_at+1u)&RING_MASK;
#if SERIAL_CONSOLE
        uint32_t received=now_ms();
        if(expire_commands(&surface,&config,received))request_snapshot=1;
        int result=serial_read(&line,&surface,&config,byte);
        track_command(result,&surface,&config,received);
        if(result==INVALID)send_text("ERR\r\n");
        else if(result!=PENDING)request_snapshot=1;
#else
        (void)midi_read(&parser,&surface,&config,byte);
#endif
    }
#endif
}
static inline void send_cc(uint32_t out,uint8_t parameter,uint8_t value){
    serial_output(out,(uint8_t)(0xb0u|(config.channel-1u)));
    serial_output(out,parameter);
    serial_output(out,value);
}
static inline void send_gate(uint32_t out,unsigned i,uint8_t value){
    if(config.notes&&i<config.keys+config.contacts){
        const uint8_t kind=value?0x90u:0x80u;
        serial_output(out,(uint8_t)(kind|(config.channel-1u)));
        serial_output(out,(uint8_t)(config.note_base+i));
        serial_output(out,value?100:0);
    }else send_cc(out,channel_cc(&config,i),value);
}
static void send_changes(uint32_t now){
    Panel *p=&surface;
    const Features *f=&config;
#if SERIAL_CONSOLE
    if(request_snapshot||p->toggle_edges||(uint32_t)(now-last_snapshot)>=f->report){
        last_snapshot=now;
        publish(now);
    }
#else
    (void)now;
    (void)last_snapshot;
#endif
    if(f->music||f->din){
        for(unsigned i=0;i<channels(f);++i)if(p->changed&BIT(i)){
            const uint8_t cc=cc_index(f,i);
            const uint8_t val=quantize(i<f->knobs?p->target.value[i]:p->physical[i]);
            if(f->music)send_cc(US1,cc,val);
            if(external_channel(f,i))send_cc(EXT_PORT,cc,val);
        }
        for(unsigned i=0;i<f->keys+f->contacts;i++)if(p->toggle_edges&BIT(i)){
            const uint8_t val=(state_bits(f,p)&BIT(i))?127:0;
            if(f->music)send_gate(US1,i,val);
            if(f->din)send_gate(EXT_PORT,i,val);
        }
    }
    request_snapshot=0;p->toggle_edges=0;p->changed=0;
}
int main(void){
    board_clock();
    wait_ms(15);
    initialise();
    uint32_t last=now_ms();
    scan_inputs(last,1);
    update_outputs(last);
    for(;;){
        const uint32_t now=now_ms();
        if((uint32_t)(now-last)<4u)continue;
        last=now;
        scan_inputs(now,0);
        poll_commands();
        update_outputs(now);
        send_changes(now);
    }
}
