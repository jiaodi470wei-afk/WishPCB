/* CH32V003. Polling only, no runtime or flash programming needed. */
.section .init,"ax",@progbits
.global _start
.type _start,@function
_start:
    .option push
    .option norelax
    la gp, __global_pointer$
    la sp, _stack
    .option pop
    la a0, _sidata
    la a1, _sdata
    la a2, _edata
1:
    bgeu a1, a2, 2f
    lw a3, 0(a0)
    sw a3, 0(a1)
    addi a0, a0, 4
    addi a1, a1, 4
    j 1b
2:
    la a1, _sbss
    la a2, _ebss
3:
    bgeu a1, a2, 4f
    sw zero, 0(a1)
    addi a1, a1, 4
    j 3b
4:
    call main
5:
    j 5b
