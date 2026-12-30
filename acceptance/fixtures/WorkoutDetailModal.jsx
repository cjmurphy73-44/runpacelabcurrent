import React, { useState } from "react";

export default function WorkoutDetailModal({ workout }) {
  const [open, setOpen] = useState(false);

  // This isolated browser fixture deliberately uses a native trigger rather
  // than Radix DialogTrigger/Slot composition. The production modal is covered
  // separately; this fixture verifies the Home tab's review interaction and
  // keeps the test independent of dialog-library internals.
  return (
    <>
      <button
        type="button"
        className="min-h-11 rounded-md bg-primary px-4 text-primary-foreground"
        onClick={() => setOpen(true)}
      >
        Review last workout
      </button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Workout details"
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-card p-5 text-card-foreground">
            <h2 className="text-lg font-semibold">Workout details</h2>
            <p className="mt-2 text-sm">
              {workout.sport} · {workout.date} · {workout.duration_minutes} min
            </p>
            <button
              type="button"
              className="mt-4 min-h-11 rounded-md border px-4"
              onClick={() => setOpen(false)}
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}
