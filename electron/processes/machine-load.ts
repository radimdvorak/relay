import { totalmem } from "node:os";
import type { MachineLoad } from "../../shared/processes";
import { freeMbNow, gpuNow, MachineCpu } from "../perf/snapshot";

/** How long a memory reading lasts: on macOS it's a `sysctl` run, and memory moves slowly. */
const memoryFor = 3000;
/** How long a GPU reading lasts: on macOS it's an `ioreg` run. */
const gpuFor = 2000;
/** Windows asking closer together than this share a CPU reading: over a few milliseconds it's all or nothing. */
const cpuFor = 500;

/** The whole computer's CPU, GPU and memory, for the Running card. */
export class MachineLoads {
  private cpu = new MachineCpu();
  private lastCpu?: { at: number; share: number | undefined };
  private free?: { at: number; mb: Promise<number> };
  private gpu?: { at: number; share: Promise<number | undefined> };

  async read(): Promise<MachineLoad> {
    const now = Date.now();
    if (!this.free || now - this.free.at > memoryFor)
      this.free = { at: now, mb: freeMbNow() };
    if (!this.gpu || now - this.gpu.at > gpuFor)
      this.gpu = { at: now, share: gpuNow() };
    if (!this.lastCpu || now - this.lastCpu.at > cpuFor)
      this.lastCpu = { at: now, share: this.cpu.read() };
    const cpu = this.lastCpu.share;
    const [freeMb, gpu] = await Promise.all([this.free.mb, this.gpu.share]);
    const totalMb = Math.round(totalmem() / 2 ** 20);
    return {
      ...(cpu === undefined ? {} : { cpu }),
      ...(gpu === undefined ? {} : { gpu }),
      usedMb: totalMb - freeMb,
      totalMb,
    };
  }
}
