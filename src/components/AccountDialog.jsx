import React, { useEffect, useId, useRef } from 'react';

export function AccountDialog({ title, onClose, children }) {
  const dialog = useRef(null);
  const headingId = useId();

  useEffect(() => {
    dialog.current.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="account-dialog" aria-labelledby={headingId} onClose={onClose}>
      <h2 id={headingId}>{title}</h2>
      {children}
    </dialog>
  );
}
