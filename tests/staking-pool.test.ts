// tests/staking-pool.test.ts

import { describe, it, expect, beforeEach } from "vitest";
import { uintCV, principalCV, someCV, noneCV } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_GENERATOR_NOT_FOUND = 101;
const ERR_NOT_OWNER = 102;
const ERR_ALREADY_STAKED = 103;
const ERR_NOT_STAKED = 104;
const ERR_LOCK_PERIOD_ACTIVE = 105;
const ERR_INVALID_UNSTAKE_TIMESTAMP = 106;
const ERR_INSUFFICIENT_BALANCE = 107;
const ERR_INVALID_NFT = 108;
const ERR_MAX_STAKE_LIMIT = 110;
const ERR_MIN_STAKE_REQUIRED = 111;
const ERR_COOLDOWN_NOT_EXPIRED = 112;
const ERR_POOL_CLOSED = 114;
const ERR_REWARD_CALC_ERROR = 115;

interface UserStake {
  stakedNftIds: number[];
  totalCapacity: number;
  lastStakeBlock: number;
  pendingUnstake: number | null;
  cooldownEnd: number;
}

interface NftStakeInfo {
  owner: string;
  stakedAt: number;
  capacityKw: number;
  unlockedAt: number | null;
}

interface PendingUnstake {
  requestBlock: number;
  unlockBlock: number;
}

interface UserRewards {
  claimableStx: number;
  lastClaimBlock: number;
}

interface Result<T> {
  ok: boolean;
  value: T;
}

class StakingPoolMock {
  state: {
    coreContract: string;
    nftMinterContract: string;
    totalStakedCapacity: number;
    totalStakedNfts: number;
    poolActive: boolean;
    minStakeCapacity: number;
    maxStakePerUser: number;
    defaultCooldownBlocks: number;
    rewardPoolStx: number;
    userStakes: Map<string, UserStake>;
    nftStakeInfo: Map<number, NftStakeInfo>;
    pendingUnstakes: Map<string, PendingUnstake>;
    userRewards: Map<string, UserRewards>;
    nftOwners: Map<number, string>;
    stxTransfers: Array<{ amount: number; from: string; to: string }>;
  } = {
    coreContract: "STVPPCORE",
    nftMinterContract: "STNFTMINTER",
    totalStakedCapacity: 0,
    totalStakedNfts: 0,
    poolActive: true,
    minStakeCapacity: 100,
    maxStakePerUser: 10000,
    defaultCooldownBlocks: 1440,
    rewardPoolStx: 0,
    userStakes: new Map(),
    nftStakeInfo: new Map(),
    pendingUnstakes: new Map(),
    userRewards: new Map(),
    nftOwners: new Map(),
    stxTransfers: [],
  };

  blockHeight = 1000;
  caller = "ST1USER";
  contractPrincipal = "STSTAKING";

  reset() {
    this.state = {
      coreContract: "STVPPCORE",
      nftMinterContract: "STNFTMINTER",
      totalStakedCapacity: 0,
      totalStakedNfts: 0,
      poolActive: true,
      minStakeCapacity: 100,
      maxStakePerUser: 10000,
      defaultCooldownBlocks: 1440,
      rewardPoolStx: 0,
      userStakes: new Map(),
      nftStakeInfo: new Map(),
      pendingUnstakes: new Map(),
      userRewards: new Map(),
      nftOwners: new Map(),
      stxTransfers: [],
    };
    this.blockHeight = 1000;
    this.caller = "ST1USER";
  }

  setCoreContract(newCore: string): Result<boolean> {
    if (this.caller !== this.state.coreContract)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.coreContract = newCore;
    return { ok: true, value: true };
  }

  setPoolActive(active: boolean): Result<boolean> {
    if (this.caller !== this.state.coreContract)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.poolActive = active;
    return { ok: true, value: true };
  }

  stakeNft(nftId: number, capacityKw: number): Result<boolean> {
    if (!this.state.poolActive) return { ok: false, value: ERR_POOL_CLOSED };
    const owner = this.state.nftOwners.get(nftId);
    if (!owner || owner !== this.caller)
      return { ok: false, value: ERR_INVALID_NFT };
    if (this.state.nftStakeInfo.has(nftId))
      return { ok: false, value: ERR_ALREADY_STAKED };
    if (capacityKw < this.state.minStakeCapacity)
      return { ok: false, value: ERR_MIN_STAKE_REQUIRED };
    const userStake = this.state.userStakes.get(this.caller) || {
      stakedNftIds: [],
      totalCapacity: 0,
      lastStakeBlock: 0,
      pendingUnstake: null,
      cooldownEnd: 0,
    };
    if (userStake.totalCapacity + capacityKw > this.state.maxStakePerUser)
      return { ok: false, value: ERR_MAX_STAKE_LIMIT };
    if (this.blockHeight < userStake.cooldownEnd)
      return { ok: false, value: ERR_COOLDOWN_NOT_EXPIRED };

    const newNftIds = [...userStake.stakedNftIds, nftId];
    if (newNftIds.length > 100)
      return { ok: false, value: ERR_INSUFFICIENT_BALANCE };

    this.state.nftStakeInfo.set(nftId, {
      owner: this.caller,
      stakedAt: this.blockHeight,
      capacityKw,
      unlockedAt: null,
    });
    this.state.userStakes.set(this.caller, {
      ...userStake,
      stakedNftIds: newNftIds,
      totalCapacity: userStake.totalCapacity + capacityKw,
      lastStakeBlock: this.blockHeight,
      cooldownEnd: this.blockHeight + this.state.defaultCooldownBlocks,
    });
    this.state.totalStakedCapacity += capacityKw;
    this.state.totalStakedNfts += 1;
    this.state.nftOwners.delete(nftId);
    return { ok: true, value: true };
  }

  initiateUnstake(nftId: number): Result<boolean> {
    const stake = this.state.nftStakeInfo.get(nftId);
    if (!stake || stake.owner !== this.caller)
      return { ok: false, value: ERR_NOT_STAKED };
    const userStake = this.state.userStakes.get(this.caller);
    if (!userStake || this.blockHeight < userStake.cooldownEnd)
      return { ok: false, value: ERR_COOLDOWN_NOT_EXPIRED };
    const unlockBlock = this.blockHeight + this.state.defaultCooldownBlocks;
    this.state.pendingUnstakes.set(`${this.caller}-${nftId}`, {
      requestBlock: this.blockHeight,
      unlockBlock,
    });
    this.state.nftStakeInfo.set(nftId, { ...stake, unlockedAt: unlockBlock });
    return { ok: true, value: true };
  }

  completeUnstake(nftId: number): Result<boolean> {
    const pendingKey = `${this.caller}-${nftId}`;
    const pending = this.state.pendingUnstakes.get(pendingKey);
    if (!pending || this.blockHeight < pending.unlockBlock)
      return { ok: false, value: ERR_LOCK_PERIOD_ACTIVE };
    const stake = this.state.nftStakeInfo.get(nftId);
    if (!stake || stake.owner !== this.caller)
      return { ok: false, value: ERR_NOT_STAKED };
    const userStake = this.state.userStakes.get(this.caller)!;

    this.state.nftStakeInfo.delete(nftId);
    this.state.pendingUnstakes.delete(pendingKey);
    this.state.userStakes.set(this.caller, {
      ...userStake,
      stakedNftIds: userStake.stakedNftIds.filter((id) => id !== nftId),
      totalCapacity: userStake.totalCapacity - stake.capacityKw,
    });
    this.state.totalStakedCapacity -= stake.capacityKw;
    this.state.totalStakedNfts -= 1;
    this.state.nftOwners.set(nftId, this.caller);
    return { ok: true, value: true };
  }

  claimStakingRewards(): Result<number> {
    const rewards = this.state.userRewards.get(this.caller) || {
      claimableStx: 0,
      lastClaimBlock: 0,
    };
    if (rewards.claimableStx === 0)
      return { ok: false, value: ERR_INSUFFICIENT_BALANCE };
    this.state.userRewards.set(this.caller, {
      claimableStx: 0,
      lastClaimBlock: this.blockHeight,
    });
    this.state.rewardPoolStx -= rewards.claimableStx;
    this.state.stxTransfers.push({
      amount: rewards.claimableStx,
      from: this.contractPrincipal,
      to: this.caller,
    });
    return { ok: true, value: rewards.claimableStx };
  }

  depositRewardPool(amount: number): Result<boolean> {
    this.state.rewardPoolStx += amount;
    this.state.stxTransfers.push({
      amount,
      from: this.caller,
      to: this.contractPrincipal,
    });
    return { ok: true, value: true };
  }

  getPoolStats() {
    return {
      totalStakedCapacity: this.state.totalStakedCapacity,
      totalStakedNfts: this.state.totalStakedNfts,
      poolActive: this.state.poolActive,
      rewardPoolBalance: this.state.rewardPoolStx,
    };
  }

  getUserStake(user: string): UserStake | null {
    return this.state.userStakes.get(user) || null;
  }

  getNftStake(nftId: number): NftStakeInfo | null {
    return this.state.nftStakeInfo.get(nftId) || null;
  }

  getPendingUnstake(user: string, nftId: number): PendingUnstake | null {
    return this.state.pendingUnstakes.get(`${user}-${nftId}`) || null;
  }

  getUserRewards(user: string): UserRewards {
    return (
      this.state.userRewards.get(user) || { claimableStx: 0, lastClaimBlock: 0 }
    );
  }

  mockNftOwnership(nftId: number, owner: string) {
    this.state.nftOwners.set(nftId, owner);
  }
}

describe("staking-pool.clar", () => {
  let pool: StakingPoolMock;

  beforeEach(() => {
    pool = new StakingPoolMock();
    pool.reset();
    pool.caller = "ST1USER";
    pool.mockNftOwnership(1, "ST1USER");
    pool.mockNftOwnership(2, "ST1USER");
  });

  it("stakes NFT successfully", () => {
    const result = pool.stakeNft(1, 500);
    expect(result.ok).toBe(true);
    const nft = pool.getNftStake(1);
    expect(nft?.owner).toBe("ST1USER");
    expect(nft?.capacityKw).toBe(500);
    const stats = pool.getPoolStats();
    expect(stats.totalStakedCapacity).toBe(500);
    expect(stats.totalStakedNfts).toBe(1);
  });

  it("enforces minimum stake", () => {
    const result = pool.stakeNft(1, 50);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_MIN_STAKE_REQUIRED);
  });

  it("respects per-user max stake", () => {
    pool.state.maxStakePerUser = 800;
    pool.stakeNft(1, 500);
    const result = pool.stakeNft(2, 400);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_MAX_STAKE_LIMIT);
  });

  it("blocks early unstake completion", () => {
    pool.stakeNft(1, 1000);
    pool.initiateUnstake(1);
    pool.blockHeight = 2000;
    const result = pool.completeUnstake(1);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_LOCK_PERIOD_ACTIVE);
  });

  it("deposits and claims rewards", () => {
    pool.caller = "STREWARD";
    pool.depositRewardPool(10000);
    pool.caller = "STVPPCORE";
    pool.stakeNft(1, 1000);
    pool.caller = "ST1USER";
    const userStake = pool.getUserStake("ST1USER")!;
    const rewardPerKw = 10000 / 1000;
    const expected = rewardPerKw * 1000;
    pool.state.userRewards.set("ST1USER", {
      claimableStx: expected,
      lastClaimBlock: 1000,
    });
    const claim = pool.claimStakingRewards();
    expect(claim.ok).toBe(true);
    expect(claim.value).toBe(expected);
    expect(pool.state.stxTransfers[1].amount).toBe(expected);
  });

  it("closes pool and blocks new stakes", () => {
    pool.caller = "STVPPCORE";
    pool.setPoolActive(false);
    pool.caller = "ST1USER";
    const result = pool.stakeNft(1, 500);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_POOL_CLOSED);
  });

  it("enforces cooldown between stakes", () => {
    pool.stakeNft(1, 1000);
    pool.blockHeight = 1500;
    const result = pool.stakeNft(2, 500);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_COOLDOWN_NOT_EXPIRED);
  });
});
