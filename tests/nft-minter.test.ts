// tests/nft-minter.test.ts

import { describe, it, expect, beforeEach } from "vitest";
import {
  uintCV,
  stringAsciiCV,
  stringUtf8CV,
  listCV,
  someCV,
  noneCV,
} from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_GENERATOR_NOT_FOUND = 101;
const ERR_ALREADY_MINTED = 102;
const ERR_INVALID_METADATA = 103;
const ERR_TRANSFER_FAILED = 104;
const ERR_NOT_OWNER = 105;
const ERR_TOKEN_LOCKED = 106;
const ERR_INVALID_LOCK_DURATION = 107;
const ERR_LOCK_NOT_EXPIRED = 108;
const ERR_INVALID_ROYALTY_RATE = 109;
const ERR_MAX_ROYALTY_EXCEEDED = 110;
const ERR_URI_TOO_LONG = 112;
const ERR_INVALID_CATEGORY = 113;
const ERR_CATEGORY_LIMIT = 114;
const ERR_INVALID_TAG = 115;
const ERR_TAG_LIMIT = 116;
const ERR_METADATA_FROZEN = 117;
const ERR_INVALID_UPDATE = 118;

interface TokenMetadata {
  generatorId: number;
  capacityKw: number;
  location: string;
  registeredAt: number;
  category: string;
  tags: string[];
  lockedUntil: number | null;
  royaltyRate: number;
  metadataVersion: number;
  mintedBy: string;
}

interface TokenLock {
  locked: boolean;
  unlockHeight: number;
  reason: string;
}

interface TokenRoyalty {
  rate: number;
  recipient: string;
}

interface OwnershipRecord {
  owner: string;
  timestamp: number;
  blockHeight: number;
}

interface Result<T> {
  ok: boolean;
  value: T;
}

class NftMinterMock {
  state: {
    lastTokenId: number;
    coreContract: string;
    metadataUriBase: string;
    royaltyRecipient: string | null;
    defaultRoyaltyRate: number;
    maxRoyaltyRate: number;
    metadataFrozen: boolean;
    owners: Map<number, string>;
    metadata: Map<number, TokenMetadata>;
    locks: Map<number, TokenLock>;
    royalties: Map<number, TokenRoyalty>;
    ownershipHistory: Map<string, OwnershipRecord>;
    ownershipHistoryIndex: number;
    maxTagsPerToken: number;
    maxCategoriesLength: number;
    maxTagLength: number;
  } = {
    lastTokenId: 0,
    coreContract: "STVPPCORE",
    metadataUriBase: "https://api.vpp.example/metadata/",
    royaltyRecipient: null,
    defaultRoyaltyRate: 500,
    maxRoyaltyRate: 1000,
    metadataFrozen: false,
    owners: new Map(),
    metadata: new Map(),
    locks: new Map(),
    royalties: new Map(),
    ownershipHistory: new Map(),
    ownershipHistoryIndex: 0,
    maxTagsPerToken: 10,
    maxCategoriesLength: 50,
    maxTagLength: 30,
  };

  blockHeight = 1000;
  caller = "ST1USER";
  contractPrincipal = "STVPPCORE";

  reset() {
    this.state = {
      lastTokenId: 0,
      coreContract: "STVPPCORE",
      metadataUriBase: "https://api.vpp.example/metadata/",
      royaltyRecipient: null,
      defaultRoyaltyRate: 500,
      maxRoyaltyRate: 1000,
      metadataFrozen: false,
      owners: new Map(),
      metadata: new Map(),
      locks: new Map(),
      royalties: new Map(),
      ownershipHistory: new Map(),
      ownershipHistoryIndex: 0,
      maxTagsPerToken: 10,
      maxCategoriesLength: 50,
      maxTagLength: 30,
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

  setMetadataUriBase(newUri: string): Result<boolean> {
    if (this.caller !== this.state.coreContract)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (!newUri || newUri.length > 256)
      return { ok: false, value: ERR_URI_TOO_LONG };
    this.state.metadataUriBase = newUri;
    return { ok: true, value: true };
  }

  setDefaultRoyaltyRate(rate: number): Result<boolean> {
    if (this.caller !== this.state.coreContract)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (rate > this.state.maxRoyaltyRate)
      return { ok: false, value: ERR_INVALID_ROYALTY_RATE };
    this.state.defaultRoyaltyRate = rate;
    return { ok: true, value: true };
  }

  freezeMetadata(): Result<boolean> {
    if (this.caller !== this.state.coreContract)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.metadataFrozen = true;
    return { ok: true, value: true };
  }

  mintNft(
    generatorId: number,
    capacityKw: number,
    location: string,
    registeredAt: number,
    category: string,
    tags: string[],
    royaltyRate: number
  ): Result<number> {
    if (this.caller !== this.state.coreContract)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (capacityKw <= 0 || !location || location.length > 100)
      return { ok: false, value: ERR_INVALID_METADATA };
    if (!category || category.length > this.state.maxCategoriesLength)
      return { ok: false, value: ERR_INVALID_CATEGORY };
    if (tags.length > this.state.maxTagsPerToken)
      return { ok: false, value: ERR_TAG_LIMIT };
    for (const tag of tags) {
      if (tag.length > this.state.maxTagLength)
        return { ok: false, value: ERR_INVALID_TAG };
    }
    const rate = royaltyRate > 0 ? royaltyRate : this.state.defaultRoyaltyRate;
    if (rate > this.state.maxRoyaltyRate)
      return { ok: false, value: ERR_INVALID_ROYALTY_RATE };

    const tokenId = this.state.lastTokenId + 1;
    this.state.owners.set(tokenId, this.caller);
    this.state.metadata.set(tokenId, {
      generatorId,
      capacityKw,
      location,
      registeredAt,
      category,
      tags,
      lockedUntil: null,
      royaltyRate: rate,
      metadataVersion: 1,
      mintedBy: this.caller,
    });
    this.state.royalties.set(tokenId, {
      rate,
      recipient: this.state.royaltyRecipient || this.caller,
    });
    const historyKey = `${tokenId}-0`;
    this.state.ownershipHistory.set(historyKey, {
      owner: this.caller,
      timestamp: this.blockHeight,
      blockHeight: this.blockHeight,
    });
    this.state.lastTokenId = tokenId;
    return { ok: true, value: tokenId };
  }

  updateMetadata(
    tokenId: number,
    newCategory: string,
    newTags: string[]
  ): Result<boolean> {
    const meta = this.state.metadata.get(tokenId);
    if (!meta) return { ok: false, value: ERR_GENERATOR_NOT_FOUND };
    if (this.state.metadataFrozen)
      return { ok: false, value: ERR_METADATA_FROZEN };
    if (this.caller !== meta.mintedBy)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newTags.length > this.state.maxTagsPerToken)
      return { ok: false, value: ERR_TAG_LIMIT };
    this.state.metadata.set(tokenId, {
      ...meta,
      category: newCategory,
      tags: newTags,
      metadataVersion: meta.metadataVersion + 1,
    });
    return { ok: true, value: true };
  }

  lockToken(
    tokenId: number,
    durationBlocks: number,
    reason: string
  ): Result<boolean> {
    const owner = this.state.owners.get(tokenId);
    if (!owner || owner !== this.caller)
      return { ok: false, value: ERR_NOT_OWNER };
    if (durationBlocks <= 0 || durationBlocks > 525600)
      return { ok: false, value: ERR_INVALID_LOCK_DURATION };
    this.state.locks.set(tokenId, {
      locked: true,
      unlockHeight: this.blockHeight + durationBlocks,
      reason,
    });
    return { ok: true, value: true };
  }

  unlockToken(tokenId: number): Result<boolean> {
    const lock = this.state.locks.get(tokenId);
    const owner = this.state.owners.get(tokenId);
    if (!lock || !owner || owner !== this.caller)
      return { ok: false, value: ERR_NOT_OWNER };
    if (this.blockHeight < lock.unlockHeight)
      return { ok: false, value: ERR_LOCK_NOT_EXPIRED };
    this.state.locks.delete(tokenId);
    return { ok: true, value: true };
  }

  transfer(
    tokenId: number,
    sender: string,
    recipient: string
  ): Result<boolean> {
    if (this.caller !== sender) return { ok: false, value: ERR_NOT_OWNER };
    const owner = this.state.owners.get(tokenId);
    if (!owner || owner !== sender) return { ok: false, value: ERR_NOT_OWNER };
    const lock = this.state.locks.get(tokenId);
    if (lock?.locked) return { ok: false, value: ERR_TOKEN_LOCKED };
    this.state.owners.set(tokenId, recipient);
    const historyIndex = this.state.ownershipHistoryIndex + 1;
    this.state.ownershipHistory.set(`${tokenId}-${historyIndex}`, {
      owner: recipient,
      timestamp: this.blockHeight,
      blockHeight: this.blockHeight,
    });
    this.state.ownershipHistoryIndex = historyIndex;
    return { ok: true, value: true };
  }

  burnNft(tokenId: number): Result<boolean> {
    if (this.caller !== this.state.coreContract)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    const owner = this.state.owners.get(tokenId);
    if (!owner) return { ok: false, value: ERR_GENERATOR_NOT_FOUND };
    this.state.owners.delete(tokenId);
    this.state.metadata.delete(tokenId);
    this.state.locks.delete(tokenId);
    this.state.royalties.delete(tokenId);
    return { ok: true, value: true };
  }

  getFullMetadata(tokenId: number): TokenMetadata | null {
    return this.state.metadata.get(tokenId) || null;
  }

  getTokenLock(tokenId: number): TokenLock | null {
    return this.state.locks.get(tokenId) || null;
  }

  getTokenRoyalty(tokenId: number): TokenRoyalty | null {
    return this.state.royalties.get(tokenId) || null;
  }
}

describe("nft-minter.clar", () => {
  let minter: NftMinterMock;

  beforeEach(() => {
    minter = new NftMinterMock();
    minter.reset();
    minter.caller = "STVPPCORE";
  });

  it("mints full-featured NFT with tags and royalty", () => {
    const result = minter.mintNft(
      42,
      2500,
      "WindFarm-North",
      1500,
      "offshore",
      ["wind", "renewable"],
      750
    );
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1);
    const meta = minter.getFullMetadata(1);
    expect(meta?.generatorId).toBe(42);
    expect(meta?.capacityKw).toBe(2500);
    expect(meta?.tags).toEqual(["wind", "renewable"]);
    expect(meta?.royaltyRate).toBe(750);
  });

  it("rejects mint from non-core", () => {
    minter.caller = "ST1HACKER";
    const result = minter.mintNft(1, 100, "Test", 1000, "test", [], 0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("enforces tag and category limits", () => {
    const longTag = "x".repeat(31);
    const result = minter.mintNft(1, 100, "Loc", 1000, "valid", [longTag], 0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_TAG);
  });

  it("locks and unlocks token", () => {
    minter.mintNft(1, 1000, "Solar", 1000, "rooftop", [], 0);
    minter.caller = "STVPPCORE";
    minter.lockToken(1, 100, "maintenance");
    const lock = minter.getTokenLock(1);
    expect(lock?.locked).toBe(true);
    minter.blockHeight = 1200;
    minter.unlockToken(1);
    expect(minter.getTokenLock(1)).toBe(null);
  });

  it("prevents transfer when locked", () => {
    minter.mintNft(1, 1000, "Test", 1000, "test", [], 0);
    minter.lockToken(1, 100, "locked");
    const transfer = minter.transfer(1, "STVPPCORE", "ST2NEW");
    expect(transfer.ok).toBe(false);
    expect(transfer.value).toBe(ERR_TOKEN_LOCKED);
  });

  it("freezes metadata and blocks updates", () => {
    minter.mintNft(1, 1000, "Old", 1000, "old", [], 0);
    minter.freezeMetadata();
    minter.caller = "STVPPCORE";
    const update = minter.updateMetadata(1, "new", ["updated"]);
    expect(update.ok).toBe(false);
    expect(update.value).toBe(ERR_METADATA_FROZEN);
  });
});
