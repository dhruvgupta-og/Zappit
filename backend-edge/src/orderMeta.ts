// Order status timestamps and the kitchen note are kept as JSON in Order.additionalNote.
// Shared by the order routes (which write it) and the metrics code (which reads it).

export interface OrderNoteMeta {
  note: string;
  prep_time_mins: number | null;
  expected_ready_at: string | null;
  accepted_at: string | null;
  ready_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  // Staff uid of the rider who picked the order up and of whoever confirmed delivery.
  // Recorded from Dec 2026 on; older orders have null here.
  picked_up_by: string | null;
  delivered_by: string | null;
}

const EMPTY: OrderNoteMeta = {
  note: '',
  prep_time_mins: null,
  expected_ready_at: null,
  accepted_at: null,
  ready_at: null,
  picked_up_at: null,
  delivered_at: null,
  picked_up_by: null,
  delivered_by: null,
};

export function parseNoteMetadata(rawNote: string | null | undefined): OrderNoteMeta {
  if (!rawNote) return { ...EMPTY };
  try {
    const trimmed = rawNote.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const p = JSON.parse(trimmed);
      return {
        note: p.note || '',
        prep_time_mins: p.prep_time_mins ? Number(p.prep_time_mins) : null,
        expected_ready_at: p.expected_ready_at || null,
        accepted_at: p.accepted_at || null,
        ready_at: p.ready_at || null,
        picked_up_at: p.picked_up_at || null,
        delivered_at: p.delivered_at || null,
        picked_up_by: p.picked_up_by || null,
        delivered_by: p.delivered_by || null,
      };
    }
  } catch {}
  return { ...EMPTY, note: rawNote };
}
