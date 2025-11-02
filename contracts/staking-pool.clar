;; staking-pool.clar

(define-constant ERR-NOT-AUTHORIZED (err u100))
(define-constant ERR-GENERATOR-NOT-FOUND (err u101))
(define-constant ERR-NOT-OWNER (err u102))
(define-constant ERR-ALREADY-STAKED (err u103))
(define-constant ERR-NOT-STAKED (err u104))
(define-constant ERR-LOCK-PERIOD-ACTIVE (err u105))
(define-constant ERR-INVALID-UNSTAKE-TIMESTAMP (err u106))
(define-constant ERR-INSUFFICIENT-BALANCE (err u107))
(define-constant ERR-INVALID-NFT (err u108))
(define-constant ERR-TRANSFER-FAILED (err u109))
(define-constant ERR-MAX-STAKE-LIMIT (err u110))
(define-constant ERR-MIN-STAKE-REQUIRED (err u111))
(define-constant ERR-COOLDOWN-NOT-EXPIRED (err u112))
(define-constant ERR-INVALID-POOL-STATE (err u113))
(define-constant ERR-POOL-CLOSED (err u114))
(define-constant ERR-REWARD-CALC-ERROR (err u115))

(define-data-var core-contract principal tx-sender)
(define-data-var nft-minter-contract principal tx-sender)
(define-data-var total-staked-capacity uint u0)
(define-data-var total-staked-nfts uint u0)
(define-data-var pool-active bool true)
(define-data-var min-stake-capacity uint u100)
(define-data-var max-stake-per-user uint u10000)
(define-data-var default-cooldown-blocks uint u1440)
(define-data-var reward-pool-stx uint u0)

(define-map user-stakes
  principal
  {
    staked-nft-ids: (list 100 uint),
    total-capacity: uint,
    last-stake-block: uint,
    pending-unstake: (optional uint),
    cooldown-end: uint
  }
)

(define-map nft-stake-info
  uint
  {
    owner: principal,
    staked-at: uint,
    capacity-kw: uint,
    unlocked-at: (optional uint)
  }
)

(define-map pending-unstakes
  { user: principal, nft-id: uint }
  { request-block: uint, unlock-block: uint }
)

(define-map user-rewards
  principal
  { claimable-stx: uint, last-claim-block: uint }
)

(define-read-only (get-pool-stats)
  (ok {
    total-staked-capacity: (var-get total-staked-capacity),
    total-staked-nfts: (var-get total-staked-nfts),
    pool-active: (var-get pool-active),
    reward-pool-balance: (var-get reward-pool-stx)
  })
)

(define-read-only (get-user-stake (user principal))
  (map-get? user-stakes user)
)

(define-read-only (get-nft-stake (nft-id uint))
  (map-get? nft-stake-info nft-id)
)

(define-read-only (get-pending-unstake (user principal) (nft-id uint))
  (map-get? pending-unstakes { user: user, nft-id: nft-id })
)

(define-read-only (get-user-rewards (user principal))
  (default-to
    { claimable-stx: u0, last-claim-block: u0 }
    (map-get? user-rewards user)
  )
)

(define-private (validate-nft-ownership (nft-id uint) (owner principal))
  (let ((nft-owner (unwrap! (contract-call? (var-get nft-minter-contract) get-owner nft-id) (err ERR-INVALID-NFT))))
    (ok (is-eq nft-owner owner))
  )
)

(define-private (validate-min-stake (capacity uint))
  (if (>= capacity (var-get min-stake-capacity)) (ok true) (err ERR-MIN-STAKE-REQUIRED))
)

(define-private (validate-max-stake (user principal) (new-capacity uint))
  (let ((current (default-to u0 (get total-capacity (map-get? user-stakes user)))))
    (if (<= (+ current new-capacity) (var-get max-stake-per-user)) (ok true) (err ERR-MAX-STAKE-LIMIT))
  )
)

(define-public (set-core-contract (new-core principal))
  (begin
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (var-set core-contract new-core)
    (ok true)
  )
)

(define-public (set-nft-minter-contract (new-minter principal))
  (begin
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (var-set nft-minter-contract new-minter)
    (ok true)
  )
)

(define-public (set-pool-active (active bool))
  (begin
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (var-set pool-active active)
    (ok true)
  )
)

(define-public (set-min-stake-capacity (capacity uint))
  (begin
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (asserts! (> capacity u0) ERR-INVALID-POOL-STATE)
    (var-set min-stake-capacity capacity)
    (ok true)
  )
)

(define-public (set-cooldown-blocks (blocks uint))
  (begin
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (asserts! (and (> blocks u0) (<= blocks u10080)) ERR-INVALID-UNSTAKE-TIMESTAMP)
    (var-set default-cooldown-blocks blocks)
    (ok true)
  )
)

(define-public (stake-nft (nft-id uint) (capacity-kw uint))
  (let (
    (user tx-sender)
    (user-data (default-to
      { staked-nft-ids: (list), total-capacity: u0, last-stake-block: u0, pending-unstake: none, cooldown-end: u0 }
      (map-get? user-stakes user)
    ))
    (existing-stake (map-get? nft-stake-info nft-id))
  )
    (asserts! (var-get pool-active) ERR-POOL-CLOSED)
    (asserts! (is-none existing-stake) ERR-ALREADY-STAKED)
    (try! (validate-nft-ownership nft-id user))
    (try! (validate-min-stake capacity-kw))
    (try! (validate-max-stake user capacity-kw))
    (let ((new-nft-list (unwrap! (as-max-len? (append (get staked-nft-ids user-data) nft-id) u100) ERR-INSUFFICIENT-BALANCE)))
      (map-set nft-stake-info nft-id
        { owner: user, staked-at: block-height, capacity-kw: capacity-kw, unlocked-at: none }
      )
      (map-set user-stakes user
        (merge user-data
          {
            staked-nft-ids: new-nft-list,
            total-capacity: (+ (get total-capacity user-data) capacity-kw),
            last-stake-block: block-height,
            cooldown-end: (+ block-height (var-get default-cooldown-blocks))
          }
        )
      )
      (var-set total-staked-capacity (+ (var-get total-staked-capacity) capacity-kw))
      (var-set total-staked-nfts (+ (var-get total-staked-nfts) u1))
      (try! (contract-call? (var-get nft-minter-contract) transfer nft-id user (as-contract tx-sender)))
      (print { event: "nft-staked", nft-id: nft-id, user: user, capacity: capacity-kw })
      (ok true)
    )
  )
)

(define-public (initiate-unstake (nft-id uint))
  (let (
    (user tx-sender)
    (stake-info (unwrap! (map-get? nft-stake-info nft-id) ERR-NOT-STAKED))
    (user-data (unwrap! (map-get? user-stakes user) ERR-NOT-STAKED))
  )
    (asserts! (is-eq (get owner stake-info) user) ERR-NOT-OWNER)
    (asserts! (>= block-height (get cooldown-end user-data)) ERR-COOLDOWN-NOT-EXPIRED)
    (asserts! (var-get pool-active) ERR-POOL-CLOSED)
    (let ((unlock-block (+ block-height (var-get default-cooldown-blocks))))
      (map-set pending-unstakes
        { user: user, nft-id: nft-id }
        { request-block: block-height, unlock-block: unlock-block }
      )
      (map-set nft-stake-info nft-id
        (merge stake-info { unlocked-at: (some unlock-block) })
      )
      (print { event: "unstake-initiated", nft-id: nft-id, unlock-at: unlock-block })
      (ok true)
    )
  )
)

(define-public (complete-unstake (nft-id uint))
  (let (
    (user tx-sender)
    (pending (unwrap! (map-get? pending-unstakes { user: user, nft-id: nft-id }) ERR-INVALID-UNSTAKE-TIMESTAMP))
    (stake-info (unwrap! (map-get? nft-stake-info nft-id) ERR-NOT-STAKED))
    (user-data (unwrap! (map-get? user-stakes user) ERR-NOT-STAKED))
  )
    (asserts! (>= block-height (get unlock-block pending)) ERR-LOCK-PERIOD-ACTIVE)
    (asserts! (is-eq (get owner stake-info) user) ERR-NOT-OWNER)
    (let (
      (new-nft-list (filter (lambda (id) (not (is-eq id nft-id))) (get staked-nft-ids user-data)))
      (new-capacity (- (get total-capacity user-data) (get capacity-kw stake-info)))
    )
      (map-delete nft-stake-info nft-id)
      (map-delete pending-unstakes { user: user, nft-id: nft-id })
      (map-set user-stakes user
        (merge user-data
          {
            staked-nft-ids: new-nft-list,
            total-capacity: new-capacity,
            pending-unstake: none
          }
        )
      )
      (var-set total-staked-capacity (- (var-get total-staked-capacity) (get capacity-kw stake-info)))
      (var-set total-staked-nfts (- (var-get total-staked-nfts) u1))
      (try! (contract-call? (var-get nft-minter-contract) transfer nft-id (as-contract tx-sender) user))
      (print { event: "unstake-completed", nft-id: nft-id, user: user })
      (ok true)
    )
  )
)

(define-public (claim-staking-rewards)
  (let (
    (user tx-sender)
    (rewards (get-user-rewards user))
    (claimable (get claimable-stx rewards))
  )
    (asserts! (> claimable u0) ERR-INSUFFICIENT-BALANCE)
    (map-set user-rewards user
      { claimable-stx: u0, last-claim-block: block-height }
    )
    (var-set reward-pool-stx (- (var-get reward-pool-stx) claimable))
    (try! (as-contract (stx-transfer? claimable tx-sender user)))
    (print { event: "rewards-claimed", user: user, amount: claimable })
    (ok claimable)
  )
)

(define-public (deposit-reward-pool (amount uint))
  (begin
    (try! (stx-transfer? amount tx-sender (as-contract tx-sender)))
    (var-set reward-pool-stx (+ (var-get reward-pool-stx) amount))
    (print { event: "reward-pool-deposit", amount: amount, sender: tx-sender })
    (ok true)
  )
)

(define-public (distribute-rewards (total-reward uint))
  (let ((total-capacity (var-get total-staked-capacity)))
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (asserts! (> total-capacity u0) ERR-REWARD-CALC-ERROR)
    (fold distribute-to-user
      (map user-stakes)
      (ok total-reward)
    )
  )
)

(define-private (distribute-to-user (entry (tuple (key principal) (value (tuple (staked-nft-ids (list 100 uint)) (total-capacity uint) (last-stake-block uint) (pending-unstake (optional uint)) (cooldown-end uint))))) (remaining (response uint uint)))
  (match remaining
    rem
      (let (
        (user (get key entry))
        (stake (get value entry))
        (user-share (/ (* (get total-capacity stake) rem) (var-get total-staked-capacity)))
        (current (get-user-rewards user))
      )
        (map-set user-rewards user
          {
            claimable-stx: (+ (get claimable-stx current) user-share),
            last-claim-block: block-height
          }
        )
        (ok (- rem user-share))
      )
    err err
  )
)