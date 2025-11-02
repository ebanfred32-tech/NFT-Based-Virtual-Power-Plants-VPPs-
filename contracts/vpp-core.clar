(define-constant ERR-NOT-AUTHORIZED (err u100))
(define-constant ERR-INVALID-GENERATOR (err u101))
(define-constant ERR-INVALID-CAPACITY (err u102))
(define-constant ERR-INVALID-LOCATION (err u103))
(define-constant ERR-INVALID-ENERGY (err u104))
(define-constant ERR-ALREADY-REGISTERED (err u105))
(define-constant ERR-NOT-REGISTERED (err u106))
(define-constant ERR-NOT-STAKED (err u107))
(define-constant ERR-ALREADY-STAKED (err u108))
(define-constant ERR-EVENT-NOT-ACTIVE (err u109))
(define-constant ERR-EVENT-EXPIRED (err u110))
(define-constant ERR-INVALID-REWARD-RATE (err u111))
(define-constant ERR-INSUFFICIENT-STAKE (err u112))
(define-constant ERR-ORACLE-NOT-SET (err u113))
(define-constant ERR-VERIFICATION-FAILED (err u114))
(define-constant ERR-REWARD-CLAIM-FAILED (err u115))
(define-constant ERR-CONTRACT-NOT-SET (err u116))
(define-constant ERR-INVALID-CONTRIBUTION (err u117))

(define-data-var next-generator-id uint u0)
(define-data-var total-staked-capacity uint u0)
(define-data-var active-event-id (optional uint) none)
(define-data-var reward-rate-per-kwh uint u100)
(define-data-var oracle-contract (optional principal) none)
(define-data-var registry-contract (optional principal) none)
(define-data-var staking-contract (optional principal) none)
(define-data-var event-contract (optional principal) none)
(define-data-var verification-contract (optional principal) none)
(define-data-var rewards-contract (optional principal) none)

(define-map generators
  uint
  {
    owner: principal,
    capacity-kw: uint,
    location: (string-utf8 100),
  energy-produced-kwh: uint,
    last-updated: uint,
    is-active: bool
  }
)

(define-map generator-by-owner principal uint)
(define-map staked-generators uint bool)
(define-map event-contributions { event-id: uint, generator-id: uint } uint)

(define-read-only (get-generator (id uint))
  (map-get? generators id)
)

(define-read-only (get-generator-by-owner (owner principal))
  (map-get? generator-by-owner owner)
)

(define-read-only (get-total-staked-capacity)
  (ok (var-get total-staked-capacity))
)

(define-read-only (get-active-event)
  (var-get active-event-id)
)

(define-read-only (get-reward-rate)
  (ok (var-get reward-rate-per-kwh))
)

(define-private (validate-capacity (capacity uint))
  (if (and (> capacity u0) (<= capacity u10000)) (ok true) (err ERR-INVALID-CAPACITY))
)

(define-private (validate-location (loc (string-utf8 100)))
  (if (and (> (len loc) u0) (<= (len loc) u100)) (ok true) (err ERR-INVALID-LOCATION))
)

(define-private (validate-energy (energy uint))
  (if (>= energy u0) (ok true) (err ERR-INVALID-ENERGY))
)

(define-public (register-generator
  (capacity-kw uint)
  (location (string-utf8 100))
)
  (let (
    (generator-id (var-get next-generator-id))
    (owner tx-sender)
    (existing-id (map-get? generator-by-owner owner))
  )
    (asserts! (is-none existing-id) ERR-ALREADY-REGISTERED)
    (try! (validate-capacity capacity-kw))
    (try! (validate-location location))
    (map-set generators generator-id
      {
        owner: owner,
        capacity-kw: capacity-kw,
        location: location,
        energy-produced-kwh: u0,
        last-updated: block-height,
        is-active: true
      }
    )
    (map-set generator-by-owner owner generator-id)
    (var-set next-generator-id (+ generator-id u1))
    (print { event: "generator-registered", id: generator-id, owner: owner })
    (ok generator-id)
  )
)

(define-public (update-generator-energy
  (generator-id uint)
  (energy-kwh uint)
)
  (let (
    (generator (unwrap! (map-get? generators generator-id) ERR-NOT-REGISTERED))
    (caller tx-sender)
  )
    (asserts! (is-eq (get owner generator) caller) ERR-NOT-AUTHORIZED)
    (try! (validate-energy energy-kwh))
    (map-set generators generator-id
      (merge generator
        {
          energy-produced-kwh: energy-kwh,
          last-updated: block-height
        }
      )
    )
    (print { event: "energy-updated", id: generator-id, energy: energy-kwh })
    (ok true)
  )
)

(define-public (stake-generator (generator-id uint))
  (let (
    (generator (unwrap! (map-get? generators generator-id) ERR-NOT-REGISTERED))
    (owner tx-sender)
    (is-staked (default-to false (map-get? staked-generators generator-id)))
    (staking-pr (unwrap! (var-get staking-contract) ERR-CONTRACT-NOT-SET))
  )
    (asserts! (is-eq (get owner generator) owner) ERR-NOT-AUTHORIZED)
    (asserts! (not is-staked) ERR-ALREADY-STAKED)
    (asserts! (get is-active generator) ERR-NOT-REGISTERED)
    (map-set staked-generators generator-id true)
    (var-set total-staked-capacity (+ (var-get total-staked-capacity) (get capacity-kw generator)))
    (try! (contract-call? staking-pr confirm-stake generator-id owner))
    (print { event: "generator-staked", id: generator-id, capacity: (get capacity-kw generator) })
    (ok true)
  )
)

(define-public (unstake-generator (generator-id uint))
  (let (
    (generator (unwrap! (map-get? generators generator-id) ERR-NOT-REGISTERED))
    (owner tx-sender)
    (is-staked (default-to false (map-get? staked-generators generator-id)))
    (staking-pr (unwrap! (var-get staking-contract) ERR-CONTRACT-NOT-SET))
  )
    (asserts! (is-eq (get owner generator) owner) ERR-NOT-AUTHORIZED)
    (asserts! is-staked ERR-NOT-STAKED)
    (map-set staked-generators generator-id false)
    (var-set total-staked-capacity (- (var-get total-staked-capacity) (get capacity-kw generator)))
    (try! (contract-call? staking-pr confirm-unstake generator-id owner))
    (print { event: "generator-unstaked", id: generator-id })
    (ok true)
  )
)

(define-public (start-vpp-event (event-id uint) (duration uint))
  (begin
    (asserts! (is-eq tx-sender (unwrap! (var-get event-contract) ERR-CONTRACT-NOT-SET)) ERR-NOT-AUTHORIZED)
    (asserts! (is-none (var-get active-event-id)) ERR-EVENT-NOT-ACTIVE)
    (var-set active-event-id (some event-id))
    (print { event: "vpp-event-started", id: event-id, duration: duration })
    (ok true)
  )
)

(define-public (end-vpp-event (event-id uint))
  (begin
    (asserts! (is-eq tx-sender (unwrap! (var-get event-contract) ERR-CONTRACT-NOT-SET)) ERR-NOT-AUTHORIZED)
    (asserts! (is-some (var-get active-event-id)) ERR-EVENT-NOT-ACTIVE)
    (asserts! (is-eq (unwrap! (var-get active-event-id) ERR-EVENT-NOT-ACTIVE) event-id) ERR-EVENT-EXPIRED)
    (var-set active-event-id none)
    (print { event: "vpp-event-ended", id: event-id })
    (ok true)
  )
)

(define-public (record-contribution
  (event-id uint)
  (generator-id uint)
  (energy-kwh uint)
)
  (let (
    (active-event (var-get active-event-id))
    (is-staked (default-to false (map-get? staked-generators generator-id)))
    (verification-pr (unwrap! (var-get verification-contract) ERR-CONTRACT-NOT-SET))
  )
    (asserts! (is-some active-event) ERR-EVENT-NOT-ACTIVE)
    (asserts! (is-eq (unwrap! active-event ERR-EVENT-NOT-ACTIVE) event-id) ERR-EVENT-EXPIRED)
    (asserts! is-staked ERR-NOT-STAKED)
    (try! (validate-energy energy-kwh))
    (map-set event-contributions { event-id: event-id, generator-id: generator-id } energy-kwh)
    (try! (contract-call? verification-pr verify-contribution event-id generator-id energy-kwh))
    (print { event: "contribution-recorded", event-id: event-id, generator-id: generator-id, energy: energy-kwh })
    (ok true)
  )
)

(define-public (claim-rewards (event-id uint) (generator-id uint))
  (let (
    (contribution (default-to u0 (map-get? event-contributions { event-id: event-id, generator-id: generator-id })))
    (reward-rate (var-get reward-rate-per-kwh))
    (total-reward (* contribution reward-rate))
    (owner (get owner (unwrap! (map-get? generators generator-id) ERR-NOT-REGISTERED)))
  )
    (asserts! (> contribution u0) ERR-INVALID-CONTRIBUTION)
    (asserts! (is-eq tx-sender owner) ERR-NOT-AUTHORIZED)
    (map-delete event-contributions { event-id: event-id, generator-id: generator-id })
    (try! (contract-call? (var-get rewards-contract) distribute owner total-reward))
    (print { event: "rewards-claimed", generator-id: generator-id, amount: total-reward })
    (ok total-reward)
  )
)

(define-public (set-reward-rate (new-rate uint))
  (begin
    (asserts! (is-eq tx-sender (unwrap! (var-get rewards-contract) ERR-CONTRACT-NOT-SET)) ERR-NOT-AUTHORIZED)
    (asserts! (<= new-rate u1000) ERR-INVALID-REWARD-RATE)
    (var-set reward-rate-per-kwh new-rate)
    (ok true)
  )
)

(define-public (set-oracle (new-oracle principal))
  (begin
    (asserts! (is-eq tx-sender (unwrap! (var-get registry-contract) ERR-CONTRACT-NOT-SET)) ERR-NOT-AUTHORIZED)
    (var-set oracle-contract (some new-oracle))
    (ok true)
  )
)

(define-public (get-contribution (event-id uint) (generator-id uint))
  (ok (default-to u0 (map-get? event-contributions { event-id: event-id, generator-id: generator-id })))
)

(define-public (is-generator-staked (generator-id uint))
  (ok (default-to false (map-get? staked-generators generator-id)))
)