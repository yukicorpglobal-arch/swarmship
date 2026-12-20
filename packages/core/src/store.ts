import { EventEmitter } from 'node:events';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { rollLedger, utcDateKey, utcMonthKey } from './guardrails.js';
import type {
  AgentRole,
  AgentStateLabel,
  AgentStatus,
  EventLevel,
  SwarmEvent,
  SwarmState,
} from './types.js';

const MAX_RECENT_EVENTS = 120;

export function createInitialAgents(): Record<AgentRole, AgentStatus> {
  return {
    scout: {
      role: 'scout',
      displayName: 'Scout',
      summary: 'Monitors Solana & AI trend signals and picks the strongest narrative.',
      status: 'idle',
      lastRunAt: null,
      lastMessage: 'Ready to scan trend feeds.',
    },
    architect: {
      role: 'architect',
      displayName: 'Architect',
      summary: 'Designs one cohesive child Ship concept and mascot aligned with $SSHIP.',
      status: 'idle',
      lastRunAt: null,
      lastMessage: 'Awaiting signal from Scout.',
    },
    gatekeeper: {
      role: 'gatekeeper',
      displayName: 'Gatekeeper',
      summary: 'Anti-spam quality gate enforcing 1 launch/day, cooldown, and min score.',
      status: 'idle',
      lastRunAt: null,
      lastMessage: 'Standing guard against token spam.',
    },
    shipyard: {
      role: 'shipyard',
      displayName: 'Shipyard',
      summary: 'Builds, simulates, and deploys Pump.fun tokens with local signing only.',
      status: 'idle',
      lastRunAt: null,
      lastMessage: 'Dry-run safe mode ready.',
    },
    herald: {
      role: 'herald',
      displayName: 'Herald',
      summary: 'Posts transparent updates to X with 70/30 fee disclosure & Solscan links.',
      status: 'idle',
      lastRunAt: null,
      lastMessage: 'Respecting X Free Tier caps.',
    },
    treasury: {
      role: 'treasury',
      displayName: 'Treasury',
      summary: 'Tracks operational SOL balance, enforces claim threshold & 70/30 accounting.',
      status: 'idle',
      lastRunAt: null,
      lastMessage: 'Monitoring dedicated SwarmShip wallet.',
    },
  };
}

export function createInitialState(agentPublicKey: string, now: Date = new Date()): SwarmState {
  return {
    version: 1,
    startedAt: now.toISOString(),
    cyclesCompleted: 0,
    lastCycleAt: null,
    agents: createInitialAgents(),
    shippedTokens: [],
    claims: [],
    treasury: {
      agentPublicKey,
      balanceSol: null,
      claimableSol: 0,
      totalClaimedSol: 0,
      totalDevShareSol: 0,
      totalHolderRewardsSol: 0,
      totalAgentShareSol: 0,
      lastCheckedAt: null,
      lastClaimAt: null,
      rpcReachable: false,
      note: 'Not checked yet.',
    },
    ledger: {
      dateUtc: utcDateKey(now),
      aiSpentUsd: 0,
      aiCallsCount: 0,
      monthUtc: utcMonthKey(now),
      xPostsToday: 0,
      xPostsThisMonth: 0,
      xLastPostAt: null,
    },
    recentEvents: [],
  };
}

export class StateStore {
  private readonly statePath: string;
  private readonly eventsPath: string;
  private readonly emitter = new EventEmitter();
  private state: SwarmState;

  constructor(private readonly dataDir: string, agentPublicKey: string) {
    mkdirSync(dataDir, { recursive: true });
    this.statePath = join(dataDir, 'state.json');
    this.eventsPath = join(dataDir, 'events.jsonl');
    this.state = this.loadOrInit(agentPublicKey);
  }

  private loadOrInit(agentPublicKey: string): SwarmState {
    if (!existsSync(this.statePath)) {
      const fresh = createInitialState(agentPublicKey);
      this.persist(fresh);
      return fresh;
    }
    try {
      const raw = readFileSync(this.statePath, 'utf8');
      const parsed = JSON.parse(raw) as SwarmState;
      parsed.ledger = rollLedger(parsed.ledger);
      parsed.treasury.agentPublicKey = agentPublicKey;
      parsed.agents = { ...createInitialAgents(), ...parsed.agents };
      return parsed;
    } catch {
      const fresh = createInitialState(agentPublicKey);
      this.persist(fresh);
      return fresh;
    }
  }

  private persist(next: SwarmState): void {
    mkdirSync(this.dataDir, { recursive: true });
    const tmpPath = `${this.statePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
    renameSync(tmpPath, this.statePath);
  }

  getState(): SwarmState {
    this.state.ledger = rollLedger(this.state.ledger);
    return structuredClone(this.state);
  }

  update(mutator: (draft: SwarmState) => void): SwarmState {
    const next = structuredClone(this.state);
    next.ledger = rollLedger(next.ledger);
    mutator(next);
    this.state = next;
    this.persist(next);
    this.emitter.emit('state', structuredClone(next));
    return structuredClone(next);
  }

  setAgentStatus(
    role: AgentRole,
    status: AgentStateLabel,
    message: string,
    timestamp: string = new Date().toISOString()
  ): void {
    this.update((draft) => {
      draft.agents[role] = {
        ...draft.agents[role],
        status,
        lastRunAt: timestamp,
        lastMessage: message,
      };
    });
  }

  emitEvent(
    role: AgentRole | 'orchestrator',
    level: EventLevel,
    message: string,
    metadata?: Record<string, unknown>
  ): SwarmEvent {
    const event: SwarmEvent = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      role,
      level,
      message,
      metadata,
    };
    mkdirSync(this.dataDir, { recursive: true });
    appendFileSync(this.eventsPath, `${JSON.stringify(event)}\n`, 'utf8');

    const next = structuredClone(this.state);
    next.recentEvents = [event, ...next.recentEvents].slice(0, MAX_RECENT_EVENTS);
    this.state = next;
    this.persist(next);
    this.emitter.emit('event', event);
    return event;
  }

  onEvent(listener: (event: SwarmEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }

  onState(listener: (state: SwarmState) => void): () => void {
    this.emitter.on('state', listener);
    return () => this.emitter.off('state', listener);
  }
}
