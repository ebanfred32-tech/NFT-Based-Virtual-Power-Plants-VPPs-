import { describe, it, expect, beforeEach } from "vitest";
import {
  Cl,
  ClarityValue,
  uintCV,
  stringUtf8CV,
  someCV,
  noneCV,
  principalCV,
} from "@stacks/transactions";

interface Generator {
  owner: string;
  capacityKw: bigint;
  location: string;
  energyProducedKwh: bigint;
  lastUpdated: bigint;
  isActive: boolean;
}

interface Result<T> {
  ok: boolean;
  value: T | number;
}

class VppCoreMock {
  state: {
    nextGeneratorId: bigint;
    totalStakedCapacity: bigint;
    activeEventId: bigint | null;
    rewardRatePerKwh: bigint;
    oracleContract: string;
    generators: Map<bigint, Generator>;
    generatorByOwner: Map<string, bigint>;
    stakedGenerators: Map<bigint, boolean>;
    eventContributions: Map<string, bigint>;
    stxTransfers: Array<{ amount: bigint; from: string; to: string }>;
    caller: string;
    blockHeight: bigint;
  } = {
    nextGeneratorId: 0n,
    totalStakedCapacity: 0n,
    activeEventId: null,
    rewardRatePerKwh: 100n,
    oracleContract: "SP0000000000000000000000000000000000000000.oracle",
    generators: new Map(),
    generatorByOwner: new Map(),
    stakedGenerators: new Map(),
    eventContributions: new Map(),
    stxTransfers: [],
    caller: "ST1TEST",
    blockHeight: 100n,
  };

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      nextGeneratorId: 0n,
      totalStakedCapacity: 0n,
      activeEventId: null,
      rewardRatePerKwh: 100n,
      oracleContract: "SP0000000000000000000000000000000000000000.oracle",
      generators: new Map(),
      generatorByOwner: new Map(),
      stakedGenerators: new Map(),
      eventContributions: new Map(),
      stxTransfers: [],
      caller: "ST1TEST",
      blockHeight: 100n,
    };
  }

  setCaller(caller: string) {
    this.state.caller = caller;
  }

  setBlockHeight(height: bigint) {
    this.state.blockHeight = height;
  }

  registerGenerator(capacityKw: bigint, location: string): Result<bigint> {
    const existing = this.state.generatorByOwner.get(this.state.caller);
    if (existing !== undefined) return { ok: false, value: 105 };
    if (capacityKw <= 0n || capacityKw > 10000n)
      return { ok: false, value: 102 };
    if (!location || location.length > 100) return { ok: false, value: 103 };
    const id = this.state.nextGeneratorId;
    const gen: Generator = {
      owner: this.state.caller,
      capacityKw,
      location,
      energyProducedKwh: 0n,
      lastUpdated: this.state.blockHeight,
      isActive: true,
    };
    this.state.generators.set(id, gen);
    this.state.generatorByOwner.set(this.state.caller, id);
    this.state.nextGeneratorId++;
    return { ok: true, value: id };
  }

  updateGeneratorEnergy(
    generatorId: bigint,
    energyKwh: bigint
  ): Result<boolean> {
    const gen = this.state.generators.get(generatorId);
    if (!gen) return { ok: false, value: 106 };
    if (gen.owner !== this.state.caller) return { ok: false, value: 100 };
    if (energyKwh < 0n) return { ok: false, value: 104 };
    this.state.generators.set(generatorId, {
      ...gen,
      energyProducedKwh: energyKwh,
      lastUpdated: this.state.blockHeight,
    });
    return { ok: true, value: true };
  }

  stakeGenerator(generatorId: bigint): Result<boolean> {
    const gen = this.state.generators.get(generatorId);
    if (!gen) return { ok: false, value: 106 };
    if (gen.owner !== this.state.caller) return { ok: false, value: 100 };
    if (this.state.stakedGenerators.get(generatorId))
      return { ok: false, value: 108 };
    if (!gen.isActive) return { ok: false, value: 106 };
    this.state.stakedGenerators.set(generatorId, true);
    this.state.totalStakedCapacity += gen.capacityKw;
    return { ok: true, value: true };
  }

  unstakeGenerator(generatorId: bigint): Result<boolean> {
    const gen = this.state.generators.get(generatorId);
    if (!gen) return { ok: false, value: 106 };
    if (gen.owner !== this.state.caller) return { ok: false, value: 100 };
    if (!this.state.stakedGenerators.get(generatorId))
      return { ok: false, value: 107 };
    this.state.stakedGenerators.set(generatorId, false);
    this.state.totalStakedCapacity -= gen.capacityKw;
    return { ok: true, value: true };
  }

  startVppEvent(eventId: bigint, duration: bigint): Result<boolean> {
    if (this.state.activeEventId !== null) return { ok: false, value: 109 };
    this.state.activeEventId = eventId;
    return { ok: true, value: true };
  }

  endVppEvent(eventId: bigint): Result<boolean> {
    if (this.state.activeEventId === null) return { ok: false, value: 109 };
    if (this.state.activeEventId !== eventId) return { ok: false, value: 110 };
    this.state.activeEventId = null;
    return { ok: true, value: true };
  }

  recordContribution(
    eventId: bigint,
    generatorId: bigint,
    energyKwh: bigint
  ): Result<boolean> {
    if (this.state.activeEventId === null) return { ok: false, value: 109 };
    if (this.state.activeEventId !== eventId) return { ok: false, value: 110 };
    if (!this.state.stakedGenerators.get(generatorId))
      return { ok: false, value: 107 };
    if (energyKwh < 0n) return { ok: false, value: 104 };
    const key = `${eventId}-${generatorId}`;
    this.state.eventContributions.set(key, energyKwh);
    return { ok: true, value: true };
  }

  claimRewards(eventId: bigint, generatorId: bigint): Result<bigint> {
    const key = `${eventId}-${generatorId}`;
    const contribution = this.state.eventContributions.get(key) || 0n;
    if (contribution === 0n) return { ok: false, value: 104 };
    const gen = this.state.generators.get(generatorId);
    if (!gen || gen.owner !== this.state.caller)
      return { ok: false, value: 100 };
    const totalReward = contribution * this.state.rewardRatePerKwh;
    this.state.eventContributions.delete(key);
    return { ok: true, value: totalReward };
  }

  setRewardRate(newRate: bigint): Result<boolean> {
    if (newRate > 1000n) return { ok: false, value: 111 };
    this.state.rewardRatePerKwh = newRate;
    return { ok: true, value: true };
  }

  getGenerator(id: bigint): Generator | null {
    return this.state.generators.get(id) || null;
  }

  getContribution(eventId: bigint, generatorId: bigint): bigint {
    return this.state.eventContributions.get(`${eventId}-${generatorId}`) || 0n;
  }

  isGeneratorStaked(id: bigint): boolean {
    return this.state.stakedGenerators.get(id) || false;
  }
}

describe("vpp-core.clar", () => {
  let core: VppCoreMock;

  beforeEach(() => {
    core = new VppCoreMock();
    core.reset();
  });

  it("registers a generator successfully", () => {
    const result = core.registerGenerator(500n, "SolarFarm-A");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0n);
    const gen = core.getGenerator(0n);
    expect(gen?.owner).toBe("ST1TEST");
    expect(gen?.capacityKw).toBe(500n);
    expect(gen?.location).toBe("SolarFarm-A");
  });

  it("prevents duplicate registration", () => {
    core.registerGenerator(500n, "SolarFarm-A");
    const result = core.registerGenerator(300n, "WindFarm-B");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(105);
  });

  it("rejects invalid capacity", () => {
    const result = core.registerGenerator(15000n, "Invalid");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(102);
  });

  it("updates energy production", () => {
    core.registerGenerator(500n, "SolarFarm-A");
    const result = core.updateGeneratorEnergy(0n, 1200n);
    expect(result.ok).toBe(true);
    const gen = core.getGenerator(0n);
    expect(gen?.energyProducedKwh).toBe(1200n);
  });

  it("stakes and unstakes generator", () => {
    core.registerGenerator(500n, "SolarFarm-A");
    let stake = core.stakeGenerator(0n);
    expect(stake.ok).toBe(true);
    expect(core.isGeneratorStaked(0n)).toBe(true);
    expect(core.state.totalStakedCapacity).toBe(500n);
    let unstake = core.unstakeGenerator(0n);
    expect(unstake.ok).toBe(true);
    expect(core.isGeneratorStaked(0n)).toBe(false);
    expect(core.state.totalStakedCapacity).toBe(0n);
  });

  it("starts and ends VPP event", () => {
    let start = core.startVppEvent(1n, 360n);
    expect(start.ok).toBe(true);
    expect(core.state.activeEventId).toBe(1n);
    let end = core.endVppEvent(1n);
    expect(end.ok).toBe(true);
    expect(core.state.activeEventId).toBe(null);
  });

  it("records contribution during active event", () => {
    core.registerGenerator(500n, "SolarFarm-A");
    core.stakeGenerator(0n);
    core.startVppEvent(1n, 360n);
    const result = core.recordContribution(1n, 0n, 800n);
    expect(result.ok).toBe(true);
    expect(core.getContribution(1n, 0n)).toBe(800n);
  });

  it("claims rewards correctly", () => {
    core.registerGenerator(500n, "SolarFarm-A");
    core.stakeGenerator(0n);
    core.startVppEvent(1n, 360n);
    core.recordContribution(1n, 0n, 1000n);
    core.endVppEvent(1n);
    const claim = core.claimRewards(1n, 0n);
    expect(claim.ok).toBe(true);
    expect(claim.value).toBe(100000n);
  });

  it("prevents claiming without contribution", () => {
    core.registerGenerator(500n, "SolarFarm-A");
    const claim = core.claimRewards(1n, 0n);
    expect(claim.ok).toBe(false);
  });

  it("updates reward rate", () => {
    core.setRewardRate(200n);
    expect(core.state.rewardRatePerKwh).toBe(200n);
  });

  it("rejects reward rate above limit", () => {
    const result = core.setRewardRate(2000n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(111);
  });
});
