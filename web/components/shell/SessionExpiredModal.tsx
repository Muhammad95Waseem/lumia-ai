"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { SESSION_EXPIRED_EVENT } from "@/lib/api";
import { isIntentionalSignOut } from "@/lib/logout";
import { MSG } from "@/lib/messages";
import { hardNavigate } from "@/lib/navigate";
import { createClient } from "@/lib/supabase/browser";

/** AUTH-L8, UX-14: when the session ends (a 401, or a sign-out in another tab) the page says so and
 * offers Log in, which returns to this same route. Nothing is wiped, so unsaved input survives. */
export function SessionExpiredModal() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = (): void => {
      if (!isIntentionalSignOut()) setOpen(true);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, show);
    const { data } = createClient().auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") show();
    });
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, show);
      data.subscription.unsubscribe();
    };
  }, []);

  function logIn(): void {
    const here = `${window.location.pathname}${window.location.search}`;
    hardNavigate(`/login?next=${encodeURIComponent(here)}&expired=1`);
  }

  return (
    <Modal
      open={open}
      title="Your session has ended"
      onClose={() => undefined}
      dismissible={false}
      size="sm"
      footer={
        <Button variant="primary" onClick={logIn}>
          Log in
        </Button>
      }
    >
      <p>{MSG.sessionExpired} You will come back to this page afterwards.</p>
    </Modal>
  );
}
