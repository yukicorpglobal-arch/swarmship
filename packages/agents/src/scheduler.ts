import type { CycleReport, SwarmConfig } from '@swarmship/core';
import type { SwarmOrchestrator } from './orchestrator.js';

export interface SchedulerStatus {
  running: boolean;
  intervalMinutes: number;
  nextRunAt: string | null;
  cyclesTriggered: number;
  lastError: string | null;
}

export interface SchedulerStartOptions {
  runImmediately?: boolean;
  intervalMsOverride?: number;
}

export class SwarmScheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private nextRunAt: string | null = null;
  private cyclesTriggered = 0;
  private lastError: string | null = null;
  private activeRun: Promise<CycleReport | null> | null = null;

  constructor(
    private readonly config: SwarmConfig,
    private readonly orchestrator: SwarmOrchestrator
  ) {}

  start(options: SchedulerStartOptions = {}): void {
    if (this.running) return;
    this.running = true;
    const intervalMs =
      options.intervalMsOverride ?? this.config.schedulerIntervalMinutes * 60_000;

    this.orchestrator.store.emitEvent(
      'orchestrator',
      'info',
      `Scheduler started (interval: ${this.config.schedulerIntervalMinutes}m, max ${this.config.maxChildLaunchesPerDay} child launch/day).`
    );

    const scheduleNext = () => {
      if (!this.running) return;
      this.nextRunAt = new Date(Date.now() + intervalMs).toISOString();
      this.timer = setTimeout(() => {
        void executeTick();
      }, intervalMs);
    };

    const executeTick = async () => {
      if (!this.running) return;
      this.nextRunAt = null;
      this.activeRun = this.orchestrator
        .runCycle()
        .then((report) => {
          this.cyclesTriggered += 1;
          this.lastError = null;
          return report;
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          this.lastError = msg;
          this.orchestrator.store.emitEvent(
            'orchestrator',
            'error',
            `Scheduled cycle failed: ${msg}`
          );
          return null;
        })
        .finally(() => {
          this.activeRun = null;
          scheduleNext();
        });
      await this.activeRun;
    };

    if (options.runImmediately) {
      void executeTick();
    } else {
      scheduleNext();
    }
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.nextRunAt = null;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.orchestrator.store.emitEvent(
      'orchestrator',
      'info',
      'Scheduler stopped cleanly.'
    );
  }

  async waitForActiveRun(): Promise<void> {
    if (this.activeRun) {
      await this.activeRun;
    }
  }

  getStatus(): SchedulerStatus {
    return {
      running: this.running,
      intervalMinutes: this.config.schedulerIntervalMinutes,
      nextRunAt: this.nextRunAt,
      cyclesTriggered: this.cyclesTriggered,
      lastError: this.lastError,
    };
  }
}
