// Settings → Cloud: what is sent, signing in, and leaving. See docs/phase-12.md, "In the app".

import { formatDateTime } from "@open-invoice/shared"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { Button } from "@ui-sdk/react/button"
import { useCallback, useEffect, useRef, useState } from "react"
import type { CloudStatusAnswer, CodeAnswer } from "@open-invoice/shared"
import { chooseAccount, deleteAccount, signOut, turnOff } from "../../cloud/actions"
import { CloudError } from "../../cloud/api"
import { useCloudSync } from "../../cloud/useCloudSync"
import { useStore } from "../../db/hooks"
import { cloudSettingQuery, saveCloudSetting, unknownEventsQuery } from "../../db/repos/cloud"
import type { Settings } from "../../db/repos/settings"
import { Ask } from "../Ask"
import { fieldId, problemAt, TextField } from "../fields"
import { useRead } from "../read"
import { useHeadingFocus } from "../useHeadingFocus"
import { SettingsFrame } from "./SettingsFrame"
import { useSettingsForm } from "./useSettingsForm"

const why = (error: unknown) => (error instanceof Error ? error.message : "That didn't work. Try again.")

// What the server says about itself and who's signed in: undefined while asking.
function useServer() {
  const { sync } = useCloudSync()
  const [server, setServer] = useState<{ status?: CloudStatusAnswer; problem?: string }>()
  const latest = useRef(0)

  const refresh = useCallback(async () => {
    const ticket = ++latest.current
    try {
      const status = await sync.api.status()
      if (ticket !== latest.current) return status
      setServer({ status })
      if (status.email !== null) sync.signedIn()
      return status
    } catch (error) {
      if (ticket !== latest.current) return
      // A host with no server answers with a page of its own.
      const code = error instanceof CloudError ? error.code : null
      setServer({ problem: code === "reply" ? "This app has no cloud server." : why(error) })
    }
  }, [sync])

  useEffect(() => {
    const tickets = latest
    void refresh().then((status) => status?.email && void sync.run())
    return () => void tickets.current++
  }, [refresh, sync])

  return { server, refresh }
}

const EMAIL_ID = "nx-cloud-email"
const CODE_ID = "nx-cloud-code"

function SignIn({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const { sync } = useCloudSync()
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  // The code that was asked for: only its request can try it. Without one, the address is asked for.
  const [asked, setAsked] = useState<CodeAnswer | null>(null)
  const step = asked ? "code" : "email"
  const [problem, setProblem] = useState("")
  const [said, setSaid] = useState("")
  const [busy, setBusy] = useState(false)
  const [focus, setFocus] = useState({ id: "", count: 0 })
  const running = useRef(false)

  // After the field is there to take it.
  useEffect(() => {
    if (focus.id) document.getElementById(focus.id)?.focus()
  }, [focus])
  const moveTo = (id: string) => setFocus((last) => ({ id, count: last.count + 1 }))

  const run = async (work: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem("")
    try {
      await work()
    } catch (error) {
      setSaid("")
      setProblem(why(error))
      moveTo(step === "email" ? EMAIL_ID : CODE_ID)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const sendCode = () =>
    run(async () => {
      const address = email.trim()
      if (!address) {
        setProblem("Enter your email address.")
        return moveTo(EMAIL_ID)
      }
      setSaid("")
      const answer = await sync.api.requestCode(address)
      setAsked(answer)
      setCode("")
      // Everyone gets the same answer, invited or not.
      setSaid(`If ${address} is invited, a code marked ${answer.label} is on its way. It lasts 10 minutes.`)
      moveTo(CODE_ID)
    })

  const signIn = () =>
    run(async () => {
      // The email shows it in two halves.
      const digits = code.replace(/\s/g, "")
      if (!/^\d{8}$/.test(digits)) {
        setProblem("Enter the 8 digits from the email.")
        return moveTo(CODE_ID)
      }
      await sync.api.signIn(email.trim(), digits, asked!.request)
      await onSignedIn()
    })

  return (
    // No agent may read the code, or sign these books in.
    <form
      className="nx-cloud-form"
      aria-label="Sign in"
      noValidate
      data-agent-hidden
      onSubmit={(event) => {
        event.preventDefault()
        void (step === "email" ? sendCode() : signIn())
      }}
    >
      {!asked ? (
        <TextField
          key="email"
          label="Your email"
          id={EMAIL_ID}
          type="email"
          autoComplete="email"
          value={email}
          onValueChange={setEmail}
        />
      ) : (
        <TextField
          key="code"
          label={`Enter the code from the email marked ${asked.label}`}
          id={CODE_ID}
          autoComplete="one-time-code"
          inputMode="numeric"
          value={code}
          onValueChange={setCode}
        />
      )}
      <p className="nx-status" role="status">
        {said}
      </p>
      <p className="nx-status nx-warning" role="alert">
        {problem}
      </p>
      <div className="nx-link-actions">
        <Button type="submit" data-variant="solid" disabled={busy}>
          {step === "email" ? (busy ? "Sending…" : "Send code") : busy ? "Signing in…" : "Sign in"}
        </Button>
        {step === "code" && (
          <>
            <Button type="button" disabled={busy} onClick={() => void sendCode()}>
              Send a new code
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => {
                setAsked(null)
                setSaid("")
                setProblem("")
                moveTo(EMAIL_ID)
              }}
            >
              Use another address
            </Button>
          </>
        )}
      </div>
    </form>
  )
}

function PaymentLink({ setting }: { setting: Settings["cloud"] }) {
  const store = useStore()
  const form = useSettingsForm(() => ({ payment_link: setting.payment_link }), {
    what: "the payment link",
    saved: "Payment link saved",
    labels: { payment_link: "Usual payment link" },
    async save({ payment_link }) {
      const values = { payment_link: payment_link.trim() }
      await store.write((db, actor) => saveCloudSetting(db, values, actor))
      return values
    },
  })
  return (
    <form
      className="nx-cloud-form"
      aria-label="Payment link"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void form.submit()
      }}
    >
      <TextField
        label="Usual payment link"
        id={fieldId("payment_link")}
        type="url"
        autoComplete="off"
        description="Optional. Stripe, Square, PayPal or Venmo. It becomes the Pay button on an invoice you send."
        error={problemAt(form.errors, "payment_link")}
        value={form.values.payment_link}
        onValueChange={(value) => form.set("payment_link", value)}
      />
      <Button type="submit" className="nx-add" disabled={form.saving}>
        Save link
      </Button>
      {form.guard}
    </form>
  )
}

/** Events the server gave for invoices that aren't in these books. */
function Unknown({ businessId }: { businessId: string }) {
  const { state } = useCloudSync()
  const count = useRead(unknownEventsQuery(businessId, state.lastOk))
  if (!count) return null
  return (
    <p>
      {count === 1
        ? "1 update is for an invoice these books don't have."
        : `${count} updates are for invoices these books don't have.`}
    </p>
  )
}

function Account() {
  const store = useStore()
  const { sync, state } = useCloudSync()
  const { server, refresh } = useServer()
  const setting = useRead(cloudSettingQuery)
  const [result, setResult] = useState({ text: "", failed: false })
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [done, setDone] = useState(0)
  const here = useRef<HTMLDivElement>(null)

  // What was pressed may be gone, taking focus with it.
  useEffect(() => {
    if (done && document.activeElement === document.body) here.current?.focus()
  }, [done, server])

  if (!setting) return null
  const status = server?.status
  const own = status?.business_id != null && status.business_id === setting.business_id

  const run = async (work: () => Promise<unknown>, said: string) => {
    setBusy(true)
    setResult({ text: "", failed: false })
    try {
      await work()
      setResult({ text: said, failed: false })
    } catch (error) {
      setResult({ text: why(error), failed: true })
    }
    await refresh()
    setBusy(false)
    setDone((count) => count + 1)
  }

  const choose = (businessId: string, said = "These books now use this account.") =>
    run(() => chooseAccount(store, businessId), said)

  const signedIn = async () => {
    const found = await refresh()
    if (!found?.business_id) return
    // Signing in puts new books with the account. Changing one is asked first.
    if (!setting.business_id) await choose(found.business_id, "Signed in.")
    else if (setting.business_id !== found.business_id) setAsking(true)
    else {
      setResult({ text: "Signed in.", failed: false })
      void sync.run()
    }
    setDone((count) => count + 1)
  }

  const unavailable = !server
    ? "Checking the server…"
    : (server.problem ?? (status?.on ? "" : "The cloud is turned off on this server."))

  return (
    <>
      <p className="nx-status" role="status">
        {unavailable}
      </p>
      {server?.problem && (
        <Button className="nx-add" onClick={() => void refresh()}>
          Try again
        </Button>
      )}
      <div className="nx-cloud-account" ref={here} tabIndex={-1} role="group" aria-label="Account">
        {status?.on && status.email === null && (
          <>
            {setting.business_id && (
              <p>These books are with an account. Sign in to keep what you sent up to date.</p>
            )}
            <SignIn onSignedIn={signedIn} />
          </>
        )}
        {status?.on && status.email !== null && (
          <>
            <p className="nx-wrap-anywhere">
              Signed in as <strong>{status.email}</strong>.
            </p>
            {own ? (
              <>
                <p>These books are with this account.</p>
                <p role="status">
                  {state.problem ??
                    (state.lastOk ? `Last up to date ${formatDateTime(new Date(state.lastOk))}.` : "Updating…")}
                </p>
                <Unknown businessId={setting.business_id} />
              </>
            ) : (
              <p>
                {setting.business_id
                  ? "These books are with another account. What was sent with it counts as not sent with this one."
                  : "These books aren't with this account yet, so nothing can be sent from them."}
              </p>
            )}
          </>
        )}
      </div>
      <p className={result.failed ? "nx-status nx-warning" : "nx-status"} role="status">
        {result.text}
      </p>
      {(setting.business_id || status?.email) && <PaymentLink setting={setting} />}
      {status?.on && status.email !== null && (
        <div className="nx-link-actions">
          {!own &&
            (setting.business_id ? (
              <Button disabled={busy} onClick={() => setAsking(true)}>
                Use this account…
              </Button>
            ) : (
              <Button
                data-variant="solid"
                disabled={busy}
                data-agent-confirm={`Puts these books with the account of ${status.email}`}
                onClick={() => void choose(status.business_id!)}
              >
                Use this account
              </Button>
            ))}
          <Button disabled={busy} onClick={() => void run(() => signOut(store), "Signed out.")}>
            Sign out
          </Button>
          {own && (
            <Ask
              label="Turn off…"
              title="Turn off the cloud?"
              description="The server's copies of the invoices you sent are deleted and their links stop working. Your books and their history stay."
              action="Turn off"
              agentConfirm="Deletes the server's copies of sent invoices and closes their links"
              disabled={busy}
              onConfirm={() => void run(() => turnOff(store), "Turned off. The links no longer work.")}
            />
          )}
          <Ask
            label="Delete account…"
            title="Delete this account?"
            description="The account and all it has on the server are deleted, and its links stop working. Your books stay."
            action="Delete account"
            agentConfirm={`Deletes the account of ${status.email} for good`}
            disabled={busy}
            onConfirm={() => void run(() => deleteAccount(store), "Deleted the account.")}
          />
        </div>
      )}
      <AlertDialog
        open={asking && Boolean(status?.business_id)}
        onOpenChange={(open, details) => {
          if (open) return
          setAsking(false)
          if (details.returnValue === "use") void choose(status!.business_id!)
        }}
      >
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Use this account for these books?</AlertDialogTitle>
          <AlertDialogDescription>
            They're with another account now. What was sent with that one counts as not sent, and its links stay as
            they are.
          </AlertDialogDescription>
          <div className="nx-dialog-actions">
            <AlertDialogClose>Not now</AlertDialogClose>
            <AlertDialogClose value="use" data-agent-confirm="Moves these books to another cloud account">
              Use this account
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export function CloudSettings() {
  const heading = useHeadingFocus()
  return (
    <SettingsFrame>
      <div className="nx-page nx-form">
        <div className="nx-head">
          <h1 ref={heading} tabIndex={-1}>
            Settings
          </h1>
        </div>
        <section className="nx-section nx-cloud" aria-labelledby="nx-cloud-title">
          <h2 id="nx-cloud-title">Cloud</h2>
          <div className="nx-muted nx-wrap-anywhere">
            <p>Send an invoice and your client gets a link to it, by email with a PDF if you choose.</p>
            <p>
              Sent, when you press Send: what the invoice's paper shows, the logo, the client's email address and your
              payment link. After that, only how much of it was paid or credited, and whether it's void.
            </p>
            <p>To: the server this app comes from, {window.location.host}. Whoever has the link can see the invoice.</p>
            <p>
              With "Email it to the client" on, the server emails that address the link and a PDF, from your business's
              name, with replies to your business's address, or yours here if the invoice has none. Cloudflare, which
              runs the server, makes the PDF and delivers the email, and says if it bounces or is marked as spam.
            </p>
            <p>Never sent: your books, notes on clients, or card and bank details.</p>
          </div>
          <Account />
        </section>
      </div>
    </SettingsFrame>
  )
}
