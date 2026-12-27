"""Build a WishPCB PWM command. Pass --port only for a wired logic-level UART."""
import argparse
import sys
import time

CHANNELS = OUT_COUNT_HERE

def packet(channel, ticks):
    if not 0 <= channel <= CHANNELS or not 0 <= ticks <= 4096 or channel == 0 and ticks:
        raise ValueError('channel 1..%d, ticks 0..4096. Use 0 0 to stop all outputs.' % CHANNELS)
    raw = ('%02d=%04d' % (channel, ticks)).encode('ascii')
    crc = 0xff
    for byte in raw:
        crc ^= byte
        for _ in range(8):
            crc = ((crc << 1) ^ (0x31 if crc & 128 else 0)) & 255
    return b'@' + raw + b'*%02X\n' % crc

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('channel', type=int)
    ap.add_argument('ticks', type=int)
    ap.add_argument('--port', help='optional pyserial device, for example COM6')
    args = ap.parse_args()
    cmd = packet(args.channel, args.ticks)
    if not args.port:
        sys.stdout.buffer.write(cmd)
        return
    import serial
    with serial.Serial(args.port, 9600, timeout=0.5, write_timeout=1) as uart:
        end = time.monotonic() + 10
        uart.reset_input_buffer()
        while time.monotonic() < end:
            if b'PWM_READY' in uart.readline():
                break
        else:
            sys.exit('No PWM_READY. Nothing sent.')
        uart.write(cmd)
        ack = b'ACK %d=%d' % (args.channel, args.ticks)
        end = time.monotonic() + 3
        while time.monotonic() < end:
            line = uart.readline().strip()
            if line == ack:
                print(line.decode())
                return
            if line.startswith(b'ERR'):
                sys.exit(line.decode(errors='replace'))
        sys.exit('No matching ACK. Check output state before retrying.')

if __name__ == '__main__':
    main()
