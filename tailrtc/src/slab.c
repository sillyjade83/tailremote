#include "tailrtc_internal.h"

#include <stdlib.h>

void tailrtc_slab_init(tailrtc_slab_t *slab)
{
    if (!slab) {
        return;
    }
    slab->slots = NULL;
    slab->capacity = 0;
    atomic_init(&slab->head, 0u);
    atomic_init(&slab->tail, 0u);
    atomic_init(&slab->drops, 0u);
}

/* Allocate once after initial negotiation, before the I/O thread starts.
 * Large AV1 keyframes can exceed 1024 packets even with no queued traffic. */
bool tailrtc_slab_allocate(tailrtc_slab_t *slab, bool av1_uhd)
{
    uint32_t capacity = av1_uhd ? TAILRTC_AV1_UHD_SLAB_SLOTS : TAILRTC_SLAB_SLOTS;
    if (slab->slots) return false;
    slab->slots = calloc(capacity, sizeof(*slab->slots));
    if (!slab->slots) return false;
    slab->capacity = capacity;
    return true;
}

uint8_t *tailrtc_slab_acquire_write(tailrtc_slab_t *slab, uint32_t *out_idx)
{
    uint32_t head = atomic_load_explicit(&slab->head, memory_order_relaxed);
    uint32_t tail = atomic_load_explicit(&slab->tail, memory_order_acquire);
    if ((head - tail) >= slab->capacity) {
        atomic_fetch_add_explicit(&slab->drops, 1u, memory_order_relaxed);
        return NULL;
    }
    *out_idx = head;
    return slab->slots[head & (slab->capacity - 1u)].data;
}

void tailrtc_slab_commit_write_ex(tailrtc_slab_t *slab,
                                  uint32_t idx,
                                  uint16_t len,
                                  uint8_t hdr_len,
                                  uint8_t twcc_offset,
                                  uint64_t enqueue_ms)
{
    tailrtc_slab_slot_t *slot = &slab->slots[idx & (slab->capacity - 1u)];
    slot->len = len;
    slot->hdr_len = hdr_len;
    slot->twcc_offset = twcc_offset;
    slot->enqueue_ms = enqueue_ms;
    atomic_store_explicit(&slab->head, idx + 1u, memory_order_release);
}

void tailrtc_slab_commit_write(tailrtc_slab_t *slab, uint32_t idx, uint16_t len, uint64_t enqueue_ms)
{
    tailrtc_slab_commit_write_ex(slab, idx, len, 0u, 0u, enqueue_ms);
}

tailrtc_slab_slot_t *tailrtc_slab_peek_slot(tailrtc_slab_t *slab, uint32_t *out_idx)
{
    uint32_t tail = atomic_load_explicit(&slab->tail, memory_order_relaxed);
    uint32_t head = atomic_load_explicit(&slab->head, memory_order_acquire);
    if (tail == head) {
        return NULL;
    }
    *out_idx = tail;
    return &slab->slots[tail & (slab->capacity - 1u)];
}

const uint8_t *tailrtc_slab_peek_read(tailrtc_slab_t *slab, uint32_t *out_idx, uint16_t *out_len, uint64_t *out_enqueue_ms)
{
    tailrtc_slab_slot_t *slot = tailrtc_slab_peek_slot(slab, out_idx);
    if (!slot) {
        return NULL;
    }
    *out_len = slot->len;
    if (out_enqueue_ms) {
        *out_enqueue_ms = slot->enqueue_ms;
    }
    return slot->data;
}

void tailrtc_slab_release_read(tailrtc_slab_t *slab, uint32_t idx)
{
    atomic_store_explicit(&slab->tail, idx + 1u, memory_order_release);
}
