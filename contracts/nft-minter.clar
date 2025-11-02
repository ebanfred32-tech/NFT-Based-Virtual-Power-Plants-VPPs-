(define-constant ERR-NOT-AUTHORIZED (err u100))
(define-constant ERR-GENERATOR-NOT-FOUND (err u101))
(define-constant ERR-ALREADY-MINTED (err u102))
(define-constant ERR-INVALID-METADATA (err u103))
(define-constant ERR-TRANSFER-FAILED (err u104))
(define-constant ERR-NOT-OWNER (err u105))
(define-constant ERR-TOKEN-LOCKED (err u106))
(define-constant ERR-INVALID-LOCK-DURATION (err u107))
(define-constant ERR-LOCK-NOT-EXPIRED (err u108))
(define-constant ERR-INVALID-ROYALTY-RATE (err u109))
(define-constant ERR-MAX-ROYALTY-EXCEEDED (err u110))
(define-constant ERR-INVALID-URI (err u111))
(define-constant ERR-URI-TOO-LONG (err u112))
(define-constant ERR-INVALID-CATEGORY (err u113))
(define-constant ERR-CATEGORY-LIMIT (err u114))
(define-constant ERR-INVALID-TAG (err u115))
(define-constant ERR-TAG-LIMIT (err u116))
(define-constant ERR-METADATA-FROZEN (err u117))
(define-constant ERR-INVALID-UPDATE (err u118))

(define-non-fungible-token vpp-generator uint)

(define-data-var last-token-id uint u0)
(define-data-var core-contract principal tx-sender)
(define-data-var metadata-uri-base (string-ascii 256) "https://api.vpp.example/metadata/")
(define-data-var royalty-recipient (optional principal) none)
(define-data-var default-royalty-rate uint u500)
(define-data-var max-royalty-rate uint u1000)
(define-data-var metadata-frozen bool false)

(define-map token-metadata
  uint
  {
    generator-id: uint,
    capacity-kw: uint,
    location: (string-utf8 100),
    registered-at: uint,
    category: (string-ascii 50),
    tags: (list 10 (string-utf8 30)),
    locked-until: (optional uint),
    royalty-rate: uint,
    metadata-version: uint,
    minted-by: principal
  }
)

(define-map token-ownership-history
  { token-id: uint, index: uint }
  { owner: principal, timestamp: uint, block-height: uint }
)

(define-map token-lock
  uint
  { locked: bool, unlock-height: uint, reason: (string-ascii 100) }
)

(define-map token-royalty
  uint
  { rate: uint, recipient: principal }
)

(define-data-var ownership-history-index uint u0)
(define-data-var max-tags-per-token uint u10)
(define-data-var max-categories-length uint u50)
(define-data-var max-tag-length uint u30)

(define-read-only (get-last-token-id)
  (ok (var-get last-token-id))
)

(define-read-only (get-token-uri (token-id uint))
  (ok (some (concat (var-get metadata-uri-base) (uint-to-ascii token-id))))
)

(define-read-only (get-owner (token-id uint))
  (ok (nft-get-owner? vpp-generator token-id))
)

(define-read-only (get-full-metadata (token-id uint))
  (map-get? token-metadata token-id)
)

(define-read-only (get-token-lock (token-id uint))
  (map-get? token-lock token-id)
)

(define-read-only (get-token-royalty (token-id uint))
  (map-get? token-royalty token-id)
)

(define-read-only (is-metadata-frozen)
  (ok (var-get metadata-frozen))
)

(define-read-only (get-ownership-history-length (token-id uint))
  (ok (default-to u0 (map-get? token-ownership-history { token-id: token-id, index: u0 })))
)

(define-private (validate-uri (uri (string-ascii 256)))
  (if (and (> (len uri) u0) (<= (len uri) u256)) (ok true) (err ERR-URI-TOO-LONG))
)

(define-private (validate-category (cat (string-ascii 50)))
  (if (and (> (len cat) u0) (<= (len cat) (var-get max-categories-length))) (ok true) (err ERR-INVALID-CATEGORY))
)

(define-private (validate-tag (tag (string-utf8 30)))
  (if (and (> (len tag) u0) (<= (len tag) (var-get max-tag-length))) (ok true) (err ERR-INVALID-TAG))
)

(define-private (validate-tags (tags (list 10 (string-utf8 30))))
  (if (<= (len tags) (var-get max-tags-per-token))
      (fold and (map validate-tag tags))
      (err ERR-TAG-LIMIT))
)

(define-private (validate-royalty-rate (rate uint))
  (if (and (>= rate u0) (<= rate (var-get max-royalty-rate))) (ok true) (err ERR-INVALID-ROYALTY-RATE))
)

(define-private (validate-lock-duration (duration uint))
  (if (and (> duration u0) (<= duration u525600)) (ok true) (err ERR-INVALID-LOCK-DURATION))
)

(define-public (set-core-contract (new-core principal))
  (begin
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (var-set core-contract new-core)
    (ok true)
  )
)

(define-public (set-metadata-uri-base (new-uri (string-ascii 256)))
  (begin
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (try! (validate-uri new-uri))
    (var-set metadata-uri-base new-uri)
    (ok true)
  )
)

(define-public (set-default-royalty-rate (rate uint))
  (begin
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (try! (validate-royalty-rate rate))
    (var-set default-royalty-rate rate)
    (ok true)
  )
)

(define-public (set-royalty-recipient (recipient (optional principal)))
  (begin
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (var-set royalty-recipient recipient)
    (ok true)
  )
)

(define-public (freeze-metadata)
  (begin
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (var-set metadata-frozen true)
    (ok true)
  )
)

(define-public (mint-nft
  (generator-id uint)
  (capacity-kw uint)
  (location (string-utf8 100))
  (registered-at uint)
  (category (string-ascii 50))
  (tags (list 10 (string-utf8 30)))
  (royalty-rate uint)
)
  (let (
    (token-id (+ (var-get last-token-id) u1))
    (recipient tx-sender)
    (final-rate (default-to (var-get default-royalty-rate) (if (> royalty-rate u0) (some royalty-rate) none)))
  )
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (asserts! (> capacity-kw u0) ERR-INVALID-METADATA)
    (asserts! (and (> (len location) u0) (<= (len location) u100)) ERR-INVALID-METADATA)
    (try! (validate-category category))
    (try! (validate-tags tags))
    (try! (validate-royalty-rate (unwrap-panic final-rate)))
    (try! (nft-mint? vpp-generator token-id recipient))
    (map-set token-metadata token-id
      {
        generator-id: generator-id,
        capacity-kw: capacity-kw,
        location: location,
        registered-at: registered-at,
        category: category,
        tags: tags,
        locked-until: none,
        royalty-rate: (unwrap-panic final-rate),
        metadata-version: u1,
        minted-by: tx-sender
      }
    )
    (map-set token-royalty token-id
      {
        rate: (unwrap-panic final-rate),
        recipient: (default-to tx-sender (var-get royalty-recipient))
      }
    )
    (map-set token-ownership-history
      { token-id: token-id, index: u0 }
      { owner: recipient, timestamp: block-height, block-height: block-height }
    )
    (var-set last-token-id token-id)
    (print { event: "nft-minted", token-id: token-id, generator-id: generator-id, owner: recipient, royalty-rate: (unwrap-panic final-rate) })
    (ok token-id)
  )
)

(define-public (update-metadata
  (token-id uint)
  (new-category (string-ascii 50))
  (new-tags (list 10 (string-utf8 30)))
)
  (let ((metadata (unwrap! (map-get? token-metadata token-id) ERR-GENERATOR-NOT-FOUND)))
    (asserts! (not (var-get metadata-frozen)) ERR-METADATA-FROZEN)
    (asserts! (is-eq tx-sender (get minted-by metadata)) ERR-NOT-AUTHORIZED)
    (try! (validate-category new-category))
    (try! (validate-tags new-tags))
    (map-set token-metadata token-id
      (merge metadata
        {
          category: new-category,
          tags: new-tags,
          metadata-version: (+ (get metadata-version metadata) u1)
        }
      )
    )
    (print { event: "metadata-updated", token-id: token-id, version: (+ (get metadata-version metadata) u1) })
    (ok true)
  )
)

(define-public (lock-token (token-id uint) (duration-blocks uint) (reason (string-ascii 100)))
  (let ((owner (unwrap! (nft-get-owner? vpp-generator token-id) ERR-GENERATOR-NOT-FOUND)))
    (asserts! (is-eq tx-sender owner) ERR-NOT-OWNER)
    (try! (validate-lock-duration duration-blocks))
    (map-set token-lock token-id
      {
        locked: true,
        unlock-height: (+ block-height duration-blocks),
        reason: reason
      }
    )
    (print { event: "token-locked", token-id: token-id, unlock-height: (+ block-height duration-blocks) })
    (ok true)
  )
)

(define-public (unlock-token (token-id uint))
  (let (
    (lock (unwrap! (map-get? token-lock token-id) ERR-TOKEN-LOCKED))
    (owner (unwrap! (nft-get-owner? vpp-generator token-id) ERR-GENERATOR-NOT-FOUND))
  )
    (asserts! (is-eq tx-sender owner) ERR-NOT-OWNER)
    (asserts! (>= block-height (get unlock-height lock)) ERR-LOCK-NOT-EXPIRED)
    (map-delete token-lock token-id)
    (print { event: "token-unlocked", token-id: token-id })
    (ok true)
  )
)

(define-public (transfer
  (token-id uint)
  (sender principal)
  (recipient principal)
)
  (let ((lock (map-get? token-lock token-id)))
    (asserts! (is-eq tx-sender sender) ERR-NOT-OWNER)
    (match (nft-get-owner? vpp-generator token-id)
      owner (asserts! (is-eq owner sender) ERR-NOT-OWNER)
      (err ERR-GENERATOR-NOT-FOUND)
    )
    (match lock
      l (asserts! (not (get locked l)) ERR-TOKEN-LOCKED)
      (ok true)
    )
    (try! (nft-transfer? vpp-generator token-id sender recipient))
    (let ((history-index (+ (var-get ownership-history-index) u1)))
      (map-set token-ownership-history
        { token-id: token-id, index: history-index }
        { owner: recipient, timestamp: block-height, block-height: block-height }
      )
      (var-set ownership-history-index history-index)
    )
    (print { event: "nft-transferred", token-id: token-id, from: sender, to: recipient })
    (ok true)
  )
)

(define-public (burn-nft (token-id uint))
  (let ((owner (unwrap! (nft-get-owner? vpp-generator token-id) ERR-GENERATOR-NOT-FOUND)))
    (asserts! (is-eq tx-sender (var-get core-contract)) ERR-NOT-AUTHORIZED)
    (try! (nft-burn? vpp-generator token-id owner))
    (map-delete token-metadata token-id)
    (map-delete token-lock token-id)
    (map-delete token-royalty token-id)
    (print { event: "nft-burned", token-id: token-id })
    (ok true)
  )
)

(define-public (set-token-royalty (token-id uint) (rate uint) (recipient principal))
  (let ((metadata (unwrap! (map-get? token-metadata token-id) ERR-GENERATOR-NOT-FOUND)))
    (asserts! (is-eq tx-sender (get minted-by metadata)) ERR-NOT-AUTHORIZED)
    (try! (validate-royalty-rate rate))
    (map-set token-royalty token-id { rate: rate, recipient: recipient })
    (print { event: "royalty-updated", token-id: token-id, rate: rate })
    (ok true)
  )
)

(define-public (get-ownership-history (token-id uint) (start-index uint) (limit uint))
  (let ((history (map-get? token-ownership-history { token-id: token-id, index: start-index })))
    (ok history)
  )
)