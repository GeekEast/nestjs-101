import type { Meta, StoryObj } from '@storybook/react-vite';
import { ArrowRight, ChevronRight } from 'lucide-react';
import {
  Alert,
  Badge,
  Brand,
  Button,
  Card,
  Choice,
  ChoiceGroup,
  Dialog,
  SelectField,
  Skeleton,
  TextField,
  Toggle,
} from '../src';
import { useState, type ReactNode } from 'react';
import './stories.css';

export default { title: 'CareFlow/System' } satisfies Meta;
type Story = StoryObj;

function RecordExample() {
  const [expanded, setExpanded] = useState(false);
  return (
    <Page title="Patient record">
      <Card>
        <h2 className="cf-heading">River Demo</h2>
        <Alert tone="danger">Allergies · Latex (reported)</Alert>
        <Dialog
          presentation={expanded ? 'full' : 'panel'}
          title="River Demo"
          description="Patient record · North clinic"
          trigger={<Button variant="secondary">Patient record</Button>}
        >
          <div className="grid gap-4 py-4">
            <Button
              className="cf-panel-toggle"
              variant="secondary"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? 'Side panel' : 'Full record'}
            </Button>
            <h3 className="cf-heading">Latex</h3>
            <p>Rash · Moderate severity</p>
            <p>Reported by patient · Awaiting verification</p>
            <Button variant="secondary">History of Latex</Button>
          </div>
        </Dialog>
      </Card>
      <Card>
        <h2 className="cf-heading">Allergy review</h2>
        <Alert tone="neutral">Allergies not yet reviewed</Alert>
        <Alert tone="success">No known allergies at this clinic.</Alert>
      </Card>
      <Card>
        <h2 className="cf-heading">Clinic access</h2>
        <Badge>Sharing is off</Badge>
        <p>Joining another clinic does not share your record.</p>
      </Card>
    </Page>
  );
}
export const HostedPatientSetup: Story = {
  render: () => (
    <Page title="Patient sign-in">
      <Card>
        <h2 className="cf-heading">Sign in</h2>
        <SelectField label="Clinic">
          <option>North clinic</option>
          <option>South clinic</option>
        </SelectField>
        <Button>Continue with Google</Button>
      </Card>
      <Card>
        <h2 className="cf-heading">Create your patient profile</h2>
        <p>
          You’re joining <strong>North clinic</strong>. Your care team will see this name.
        </p>
        <TextField
          label="Display name"
          hint="Use a fictional name for this training clinic."
          required
        />
        <Button>Create patient profile</Button>
        <Button variant="secondary">Back to sign in</Button>
      </Card>
      <Card>
        <Alert tone="warning">This setup is no longer valid. Sign in again to continue.</Alert>
        <Button variant="secondary">Back to sign in</Button>
      </Card>
    </Page>
  ),
};

export const PatientBooking: Story = {
  render: () => (
    <Page title="Book a visit">
      <Card>
        <h2 className="cf-heading">By clinician</h2>
        <TextField label="Search by clinician name" type="search" />
        <strong>Seen before</strong>
        <Button variant="secondary">Dr Mia Chen · Next available Wed, 9 Jun at 2 pm</Button>
      </Card>
      <Card>
        <h2 className="cf-heading">Your visit</h2>
        <p>Dr Mia Chen · Video · 30 min</p>
        <p>Wednesday, 9 June at 2 pm AEST · $80.00 AUD</p>
        <Button>Review booking</Button>
      </Card>
      <Alert tone="warning">
        Your selected time is no longer available. Choose another time.
      </Alert>
    </Page>
  ),
};
export const Notifications: Story = {
  render: () => (
    <Page title="Notifications">
      <Card>
        <h2 className="cf-heading">Appointment confirmed</h2>
        <p>Wednesday, 9 June 2027 at 2:30 pm</p>
        <Badge>Unread</Badge> <Button variant="ghost">Mark as read</Button>
      </Card>
      <Card>
        <h2 className="cf-heading">No notifications yet</h2>
        <p>Your next booking confirmation will appear here.</p>
      </Card>
      <Dialog
        trigger={<Button variant="secondary">Delivery settings</Button>}
        title="Delivery settings"
        description="Booking updates always appear here."
      >
        <label>
          <input type="checkbox" defaultChecked /> Appointment reminders
        </label>
        <label>
          <input type="checkbox" /> Email copies
        </label>
        <p>Copies stay in this demo. No email is sent.</p>
      </Dialog>
      <Alert tone="warning">
        Settings changed in another tab. Review the latest settings and try again.
      </Alert>
    </Page>
  ),
};
export const MedicalRecord: Story = { render: () => <RecordExample /> };

export const NoteTemplates: Story = {
  render: () => (
    <Page title="Note templates">
      <Card>
        <h2 className="cf-heading">SOAP</h2>
        <Badge>Default</Badge>
        <p>Subjective · Objective · Assessment · Plan</p>
        <Button variant="secondary">Customize</Button>
      </Card>
      <Card>
        <h2 className="cf-heading">My templates</h2>
        <h3>Follow-up visit</h3>
        <Button variant="ghost">Set default</Button>
        <SelectField
          label="Note template"
          defaultValue="personal"
          hint="For this visit only. Applies to manual and AI notes."
        >
          <optgroup label="My templates">
            <option value="personal">Follow-up visit</option>
          </optgroup>
          <optgroup label="System templates">
            <option value="soap">SOAP · System</option>
          </optgroup>
        </SelectField>
      </Card>
      <Card>
        <TextField label="Template name" defaultValue="Follow-up visit" />
        <label htmlFor="note-source">Template text</label>
        <textarea
          id="note-source"
          rows={5}
          defaultValue={'# Progress\n[Describe changes]\n- **Review**: [Next steps]'}
        />
        <TextField label="Global instructions" defaultValue="Keep sentences brief." />
        <SelectField label="Missing information">
          <option>Not documented</option>
          <option>Leave blank</option>
          <option>Omit empty lines and sections</option>
        </SelectField>
        <h3 className="cf-heading">Structure</h3>
        <strong>Progress</strong>
        <mark>Describe changes</mark>
        <ul>
          <li>
            <strong>Review</strong>: <mark>Next steps</mark>
          </li>
        </ul>
        <Button>Save template</Button>
      </Card>
      <Card>
        <h3 className="cf-heading">Example note</h3>
        <Badge>Synthetic session</Badge>
        <p>Progress</p>
        <p>Sleep has improved from four to six hours.</p>
        <Button variant="secondary">Test with sample session</Button>
      </Card>
      <Alert tone="warning">This template changed. Choose a current version.</Alert>
    </Page>
  ),
};

export const InPersonVisit: Story = {
  render: () => (
    <Page title="Waiting room">
      <Card>
        <Badge>In person</Badge>
        <h2 className="cf-heading">Your clinician is ready</h2>
        <p>Harbour Practice · 10 Example Street, Sydney</p>
        <p>Please meet your clinician at reception.</p>
      </Card>
      <Card>
        <h2 className="cf-heading">Room microphone</h2>
        <Badge>Consent given</Badge>
        <p>Microphone off. Only start when everyone in the room agrees.</p>
        <Button>Start microphone</Button>
      </Card>
      <Card>
        <h2 className="cf-heading">Live transcript</h2>
        <p>
          <strong>Room mic · 1-S1</strong> How long has it been?
        </p>
        <p>
          <strong>Room mic · 1-S2</strong> Since yesterday.
        </p>
        <Button variant="secondary">Create SOAP draft</Button>
      </Card>
      <Alert tone="warning">Transcription is off. Continue with manual notes.</Alert>
    </Page>
  ),
};

export const VisitNoteReview: Story = {
  render: () => (
    <Page title="Visit notes">
      <Card>
        <h2 className="cf-heading">Live transcript</h2>
        <Badge>Speechmatics AU</Badge>
        <p>
          <strong>Patient mic · 1-S1</strong> I have no fever.
        </p>
        <Button variant="secondary">Create SOAP draft</Button>
      </Card>
      <Alert>Preparing draft…</Alert>
      <Alert tone="warning">
        Draft unavailable. Check consent and retry in 15 seconds, or write notes manually.
      </Alert>
      <Card>
        <h2 className="cf-heading">Review draft</h2>
        <details>
          <summary>Check SOAP sources</summary>
          <p>Patient mic · 1-S1 — I have no fever.</p>
        </details>
        <p>Subjective</p>
        <p>No fever reported.</p>
        <Button>Add to internal notes</Button>
      </Card>
    </Page>
  ),
};

export const StripeSandbox: Story = {
  render: () => (
    <Page title="Stripe test payment">
      <Card>
        <h2 className="cf-heading">Amount due</h2>
        <p>Dr Mia Chen · $80.00 AUD</p>
        <Dialog
          trigger={<Button>Pay now</Button>}
          title="Confirm payment"
          description="Use a test card on Stripe Checkout. No money will be charged."
          confirm="Confirm $80.00 AUD"
          cancel="Go back"
          onConfirm={() => {}}
        >
          <strong>Dr Mia Chen · 7 Jan 2035</strong>
        </Dialog>
      </Card>
      <Alert>
        Waiting for Stripe confirmation. This page updates automatically. Use Pay now to resume
        checkout.
      </Alert>
      <Alert tone="warning">Checkout expired. Review the invoice to start again.</Alert>
      <Badge tone="success">Paid</Badge> Stripe test card
    </Page>
  ),
};

export const PatientBilling: Story = {
  render: () => (
    <Page title="Patient billing">
      <Card>
        <h2 className="cf-heading">Amount due</h2>
        <p>Dr Mia Chen · $80.00 AUD</p>
        <Dialog
          trigger={<Button>Pay now</Button>}
          title="Confirm payment"
          description="This payment is simulated. No money will be charged."
          confirm="Confirm $80.00 AUD"
          cancel="Go back"
          onConfirm={() => {}}
        >
          <strong>Dr Mia Chen · 7 Jan 2035</strong>
        </Dialog>
      </Card>
      <Alert>Confirming simulated payment…</Alert>
      <Alert tone="success">
        Paid $80.00 for your visit with Dr Mia Chen. No money was charged.
      </Alert>
      <Card>
        <h2 className="cf-heading">Payment history</h2>
        <p>
          <Badge tone="success">Paid</Badge> Demo card · $80.00
        </p>
        <p>
          <Badge>Refunded</Badge> Demo card · $65.00
        </p>
      </Card>
      <Alert tone="warning">
        We could not confirm the payment. Check the latest invoice status before trying again.
      </Alert>
      <Alert tone="danger">We could not load your invoices.</Alert>
      <Button variant="secondary">Try again</Button>
    </Page>
  ),
};

export const PrescriptionReview: Story = {
  render: () => (
    <Page title="Prescription review">
      <Card>
        <h2 className="cf-heading">Dr Mia Chen</h2>
        <p>
          You can ask for one review during this visit. This exercise cannot issue a
          prescription.
        </p>
        <Button>Request review</Button>
      </Card>
      <Card>
        <h2 className="cf-heading">Prescription request pending</h2>
        <p>Approve or decline this simulated request before completing the visit.</p>
        <div className="examples">
          <Button>Approve</Button>
          <Button variant="secondary">Decline</Button>
        </div>
      </Card>
      {['approved', 'declined'].map((status) => (
        <Card key={status}>
          <h2 className="cf-heading">Prescription request {status}</h2>
          <p>Simulation only. No prescription was issued.</p>
        </Card>
      ))}
    </Page>
  ),
};

export const VisitPreparation: Story = {
  render: () => (
    <Page title="Prepare for your visit">
      <Card>
        <h2 className="cf-heading">Dr Mia Chen</h2>
        <p>Optional before check-in. Use fictional details only.</p>
        <TextField label="Reason for visit" defaultValue="Review my exercise plan" />
        <div className="examples">
          <Button>Share with clinician</Button>
          <Button variant="secondary">Save draft</Button>
        </div>
      </Card>
      <Alert tone="success">Draft saved. Only you can see these edits.</Alert>
      <Alert tone="warning">
        Your answers or visit changed. Reload the latest version before editing again.
      </Alert>
      <details open>
        <summary>Patient answers · Review my exercise plan</summary>
        <p>Check my progress since the last visit.</p>
      </details>
    </Page>
  ),
};

export const VisitHistory: Story = {
  render: () => (
    <Page title="Visit history">
      <Card>
        <h2 className="cf-heading">Dr Mia Chen</h2>
        <p>Completed · 4 Jan 2035 · Sydney time</p>
        <h3>Consultation summary</h3>
        <p>We reviewed the fictional visit together.</p>
        <h3>Follow-up instructions</h3>
        <p>Book another demo appointment.</p>
        <Button>Book again with Dr Mia Chen</Button>
      </Card>
      <Card>
        <h2 className="cf-heading">Earlier visit</h2>
        <p>No summary was provided for this visit.</p>
      </Card>
      <Alert tone="warning">
        This visit changed elsewhere. Reload to review the saved version.
      </Alert>
    </Page>
  ),
};
export const WaitingRoom: Story = {
  render: () => (
    <Page title="Waiting room">
      <Card>
        <h2 className="cf-heading">You’re checked in</h2>
        <p>Dr Mia Chen · 9:30 am · Sydney time</p>
        <Button variant="secondary">Leave waiting room</Button>
      </Card>
      <Card>
        <h2 className="cf-heading">Patient called</h2>
        <p>River Demo · Checked in at 9:18 am</p>
        <Button>Start consultation</Button>
        <Button variant="secondary">Release call</Button>
      </Card>
      <Card>
        <h2 className="cf-heading">Consultation in progress</h2>
        <p>Save internal notes and a patient summary before completing this visit.</p>
        <Button>Save draft</Button>
        <Button disabled>Complete consultation</Button>
      </Card>
      <Alert tone="success">Consultation complete.</Alert>
    </Page>
  ),
};

const colors = [
  'canvas',
  'surface',
  'ink',
  'muted',
  'primary',
  'accent',
  'tint',
  'selected',
  'focus',
  'danger',
  'success',
  'warning',
];

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="gallery">
      <Brand />
      <h1 className="cf-title">{title}</h1>
      {children}
    </main>
  );
}

export const Foundations: Story = {
  render: () => (
    <Page title="Warm, clear, compact">
      <p>Use display type for page titles and plain, tabular text for repeated choices.</p>
      <Card>
        <h2 className="cf-heading">Semantic colours</h2>
        <div className="swatches">
          {colors.map((name) => (
            <div key={name}>
              <div style={{ backgroundColor: `var(--color-${name})` }} />
              {name}
            </div>
          ))}
        </div>
      </Card>
      <Card>
        <h2 className="cf-heading">Rhythm and emphasis</h2>
        <p>4 px spacing unit · 8 px compact radius · 12 px fields · 20 px panels</p>
        <div className="examples">
          <Button>
            Continue <ArrowRight aria-hidden size={18} />
          </Button>
          <Button variant="secondary">Go back</Button>
          <Badge tone="success">Complete</Badge>
        </div>
      </Card>
    </Page>
  ),
};

export const Actions: Story = {
  render: () => (
    <Page title="Actions">
      <Card>
        <div className="examples">
          <Button>Continue</Button>
          <Button variant="secondary">Back</Button>
          <Button variant="ghost">Edit</Button>
          <Button variant="danger">Remove</Button>
          <Button disabled>Unavailable</Button>
          <Button aria-label="Next" size="icon">
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </Card>
      <ToggleExample />
      <Dialog
        trigger={<Button variant="secondary">Review changes</Button>}
        title="Discard changes?"
        description="Your draft will be removed."
        confirm="Discard"
        cancel="Keep editing"
        destructive
        onConfirm={() => {}}
      >
        <p>This action cannot be undone.</p>
      </Dialog>
    </Page>
  ),
};

function ToggleExample() {
  const [pressed, press] = useState(false);
  return (
    <Toggle pressed={pressed} onClick={() => press(!pressed)}>
      Compact view
    </Toggle>
  );
}

export const AppointmentStates: Story = {
  render: () => (
    <Page title="Appointment states">
      <Card>
        <h2 className="cf-heading" id="choose-clinician">
          Choose a clinician
        </h2>
        <ChoiceGroup aria-labelledby="choose-clinician" defaultValue="any" className="options">
          <Choice value="any">Any available clinician</Choice>
          <Choice value="mia">
            <span>
              <strong>Dr Mia Chen</strong>
              <br />
              General practice · MBBS, FRACGP
              <br />
              English, Mandarin
            </span>
          </Choice>
        </ChoiceGroup>
      </Card>
      <Card>
        <h2 className="cf-heading">Sydney time</h2>
        <TimeChoices />
      </Card>
      <Alert tone="success">Appointment booked.</Alert>
      <Alert tone="warning">
        That time is no longer available. Check your appointments or choose another time.
      </Alert>
      <Alert tone="warning">
        We could not confirm the change. Check My appointments before trying again.
      </Alert>
      <Alert tone="danger">We could not load your clinic schedule.</Alert>
    </Page>
  ),
};

function TimeChoices() {
  const [selected, select] = useState('9:00 am');
  return (
    <div className="examples">
      {['9:00 am', '9:30 am'].map((time) => (
        <Toggle
          key={time}
          pressed={selected === time}
          onClick={() => select(selected === time ? '' : time)}
        >
          {time}
        </Toggle>
      ))}
      <Toggle pressed={false} disabled>
        10:00 am · Busy
      </Toggle>
    </div>
  );
}

export const Fields: Story = {
  render: () => (
    <Page title="Form controls">
      <Card>
        <TextField
          label="Full name"
          hint="Enter your preferred name."
          placeholder="Jamie Davis"
        />
        <TextField
          label="Email address"
          error="Enter a valid email address."
          type="email"
          defaultValue="example"
        />
        <SelectField label="Language">
          <option>English</option>
          <option>French</option>
        </SelectField>
        <ChoiceGroup aria-label="Choose a layout" defaultValue="standard" className="options">
          <Choice value="standard">Standard</Choice>
          <Choice value="compact">Compact</Choice>
        </ChoiceGroup>
      </Card>
    </Page>
  ),
};

export const PortalOpening: Story = {
  render: () => (
    <main style={{ width: 'min(92%, 28rem)', margin: '12vh auto', display: 'grid', gap: 24 }}>
      <Brand />
      <Skeleton label="Checking your session" />
    </main>
  ),
};

export const PortalSectionLoading: Story = {
  render: () => (
    <Page title="My visits">
      <p>North clinic · Sydney time</p>
      <Skeleton variant="section" label="Loading appointments" />
    </Page>
  ),
};

export const InboxLoading: Story = {
  render: () => (
    <Page title="My inbox">
      <Skeleton variant="rows" label="Loading inbox" />
    </Page>
  ),
};

export const Feedback: Story = {
  render: () => (
    <Page title="Feedback">
      <div className="examples">
        {(['neutral', 'success', 'warning', 'danger'] as const).map((tone, i) => (
          <Badge key={tone} tone={tone}>
            {['Draft', 'Complete', 'Pending', 'Failed'][i]}
          </Badge>
        ))}
      </div>
      <Alert>Updates appear here.</Alert>
      <Alert tone="success">Changes saved.</Alert>
      <Alert tone="warning">Reconnect to refresh.</Alert>
      <Alert tone="danger">Could not load this page. Try again.</Alert>
      <Skeleton label="Loading results" />
    </Page>
  ),
};
export const RescheduleStates: Story = {
  render: () => (
    <Page title="Reschedule an appointment">
      <Card className="grid gap-4 p-5">
        <Badge>Changing time</Badge>
        <h2 className="cf-heading">Dr Mia Chen</h2>
        <p>Current appointment · Monday at 9:00 am</p>
        <Dialog
          trigger={<Button>Review change</Button>}
          title="Review your change"
          description="Your clinician stays the same. Confirming releases your current time."
          confirm="Confirm reschedule"
          cancel="Change selection"
          onConfirm={() => {}}
        >
          <strong>Dr Mia Chen</strong>
          <p>Current time · Monday at 9:00 am</p>
          <p>New time · Wednesday at 2:00 pm</p>
        </Dialog>
        <Button variant="secondary">Keep current time</Button>
      </Card>
      <Alert tone="warning">
        This appointment has changed. Check the latest time in My appointments.
      </Alert>
      <Alert tone="success">Appointment rescheduled.</Alert>
    </Page>
  ),
};

export const AvailabilityStates: Story = {
  render: () => (
    <Page title="Clinician availability">
      <Card className="grid gap-4 p-5">
        <h2 className="cf-heading">Tuesday · Sydney time</h2>
        <div>
          <Badge tone="success">Available</Badge> 9:00 am
        </div>
        <Dialog
          title="Withdraw this time?"
          description="Patients will no longer see this opening."
          confirm="Withdraw time"
          cancel="Keep available"
          destructive
          onConfirm={() => {}}
          trigger={<Button variant="secondary">Withdraw 9:00 am</Button>}
        >
          <p>North clinic · 9:00 am</p>
        </Dialog>
        <div>
          <Badge>Booked</Badge> 9:30 am · River Demo
        </div>
        <Alert tone="warning">This range overlaps your schedule. Choose another time.</Alert>
        <Alert tone="success">Availability published.</Alert>
      </Card>
    </Page>
  ),
};

function BookingReview() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<'selected' | 'unknown' | 'verified'>('selected');
  return (
    <Page title="Booking review and recovery">
      <Card className="grid gap-4 p-5">
        <h2 className="cf-heading">My appointments</h2>
        <div>
          <Badge tone={state === 'verified' ? 'success' : 'neutral'}>
            {state === 'verified' ? 'Next appointment' : 'Selected time'}
          </Badge>
        </div>
        <strong>Dr Mia Chen</strong>
        <p>Friday, 25 Dec · 11:00 am AEDT</p>
        {state === 'selected' ? (
          <Dialog
            open={open}
            onOpenChange={setOpen}
            trigger={
              <Button>
                Review booking <ArrowRight size={17} aria-hidden />
              </Button>
            }
            title="Review your booking"
            description="Book a 30-minute visit at North clinic for River Demo?"
            confirm="Confirm booking"
            cancel="Change selection"
            onConfirm={() => setState('unknown')}
          >
            <p>Dr Mia Chen · Friday, 25 Dec · 11:00 am AEDT</p>
          </Dialog>
        ) : state === 'unknown' ? (
          <>
            <Alert tone="warning">We could not confirm the change or load your schedule.</Alert>
            <Button variant="secondary" onClick={() => setState('verified')}>
              Check again
            </Button>
          </>
        ) : (
          <>
            <Alert tone="success">Appointment booked.</Alert>
            <Button variant="ghost" onClick={() => setState('selected')}>
              Reset example
            </Button>
          </>
        )}
      </Card>
    </Page>
  );
}
export const BookingRecovery: Story = { render: () => <BookingReview /> };

export const UpcomingVisit: Story = {
  render: () => (
    <Page title="Next appointment">
      <section className="visit-example">
        <div>
          <h2 className="cf-heading">11:00 am AEDT</h2>
          <p>Tue, 16 Mar 2027 · 30 minutes · Sydney time</p>
        </div>
        <div>
          <strong>Dr Mia Chen</strong>
          <p>General practice</p>
        </div>
        <div className="examples">
          <Button>Reschedule</Button>
          <Button variant="ghost">Cancel appointment</Button>
        </div>
      </section>
      <h2 className="cf-heading">Book another visit</h2>
      <ChoiceGroup aria-label="Choose a clinician" defaultValue="chen" className="options">
        <Choice value="chen">Dr Mia Chen · 11:30 am AEDT</Choice>
        <Choice value="patel">Dr Arjun Patel · 1:00 pm AEDT</Choice>
      </ChoiceGroup>
    </Page>
  ),
};

export const ScheduleOverview: Story = {
  render: () => (
    <Page title="My schedule">
      <Card className="grid gap-4 p-5">
        <h2 className="cf-heading">Today · Sydney time</h2>
        <p>1 booked · 4 available</p>
        <div>
          <Badge tone="success">Next patient</Badge> River Demo
        </div>
        <strong>Friday, 25 Dec · 11:00 am AEDT</strong>
        <a href="#booking">View in schedule</a>
        <table className="schedule-example">
          <caption>Sydney time</caption>
          <thead>
            <tr>
              <th>Time</th>
              <th>Thu 24</th>
              <th>Fri 25</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">11:00 am</th>
              <td>Available</td>
              <td id="booking">River Demo · Next patient</td>
            </tr>
            <tr>
              <th scope="row">11:30 am</th>
              <td>Booked</td>
              <td>Available</td>
            </tr>
          </tbody>
        </table>
      </Card>
      {['Loading schedule', 'No times published this week.'].map((status) => (
        <Card key={status} className="grid gap-4 p-5">
          <h2 className="cf-heading">Next week</h2>
          <p role="status">{status}</p>
          <table className="schedule-example">
            <caption>28 Dec – 3 Jan · Sydney time</caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Thu 31</th>
                <th scope="col">Fri 1</th>
              </tr>
            </thead>
            <tbody>
              {['11:00 am', '11:30 am'].map((time) => (
                <tr key={time}>
                  <th scope="row">{time}</th>
                  <td />
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
    </Page>
  ),
};

export const HybridBooking: Story = {
  render: function Hybrid() {
    const [mode, setMode] = useState('video');
    const [practice, setPractice] = useState('Harbour practice');
    const [open, setOpen] = useState(false);
    return (
      <Page title="General consultation">
        <p>30 min · $80.00 AUD</p>
        <ChoiceGroup aria-label="Consultation type" value={mode} onValueChange={setMode}>
          <Choice value="video">Video</Choice>
          <Choice value="phone">Phone</Choice>
          <Choice value="in_person">In person</Choice>
        </ChoiceGroup>
        {mode === 'in_person' && (
          <>
            <strong>{practice}</strong>
            <Dialog
              open={open}
              onOpenChange={setOpen}
              trigger={<Button variant="secondary">Find a practice</Button>}
              title="Find a practice"
              description="North clinic · General consultation · $80.00 AUD"
            >
              <TextField
                label="Suburb, postcode or practice"
                defaultValue="Chatswood, NSW 2067"
                readOnly
              />
              <p>Approximate straight-line distances</p>
              {['Park practice', 'Harbour practice'].map((name, i) => (
                <Button
                  variant="secondary"
                  key={name}
                  onClick={() => {
                    setPractice(name);
                    setOpen(false);
                  }}
                >
                  {name} · {i ? '7.5 km' : '0.1 km'}
                </Button>
              ))}
              <Alert tone="warning">
                Location unavailable. Enter a suburb or postcode instead.
              </Alert>
            </Dialog>
          </>
        )}
        {mode === 'phone' ? (
          <Alert>No phone appointments available. Try another visit type.</Alert>
        ) : (
          <Card>
            <strong>Dr Mia Chen</strong>
            <p>7 Jan 2035 · 10:00 am Sydney time</p>
            <Dialog
              title="Review your booking"
              trigger={<Button>Review booking</Button>}
              description="Pay after your visit."
              confirm="Confirm booking"
              cancel="Change selection"
              onConfirm={() => {}}
            >
              <p>{mode === 'video' ? 'Video' : 'In person · ' + practice} · $80.00 AUD</p>
            </Dialog>
          </Card>
        )}
      </Page>
    );
  },
};

export const VisitTranscription: Story = {
  render: () => (
    <section>
      <h3>
        AI visit notes <Badge>Transcribing</Badge>
      </h3>
      <p>Only the clinician sees the transcript. Audio is never saved.</p>
      <Button variant="secondary">Withdraw consent</Button>
      <h3>
        Live transcript <Badge>English</Badge>
      </h3>
      <p>
        <strong>Patient</strong> I would like to rest
      </p>
      <p>
        <strong>Clinician</strong> Let us meet again next week
      </p>
      <Button variant="secondary">Create draft</Button>
      <h3>
        AI visit notes <Badge>Unavailable</Badge>
      </h3>
      <p>Transcription is off. Continue with manual notes.</p>
    </section>
  ),
};

export const VisitConsent: Story = {
  render: () => (
    <Card>
      <h2 className="cf-heading">
        AI visit notes <Badge>Demo only</Badge>
      </h2>
      <p>This demo saves the choice only. No audio is recorded or transcribed.</p>
      <h3>Clinician</h3>
      <Button variant="secondary">Ask for consent</Button>
      <p>Waiting for the patient’s choice. You can continue the consultation.</p>
      <h3>Patient</h3>
      <p>
        Your clinician is asking to use AI to transcribe this visit and draft notes for their
        review. Your care is the same either way. You can withdraw during the visit.
      </p>
      <Button variant="secondary">Allow AI notes</Button>{' '}
      <Button variant="secondary">Decline</Button>
      <p>You allowed AI notes for this visit only.</p>
      <Button variant="secondary">Withdraw consent</Button>
      <p>You declined. Your visit continues as usual.</p>
      <p>You withdrew consent. Your visit continues as usual.</p>
    </Card>
  ),
};

export const TranscriptReview: Story = {
  render: () => (
    <Page title="Transcript review">
      <Card>
        <h2 className="cf-heading">Review finished speech</h2>
        <Badge>2 of 3 included</Badge>
        <p>Correct only what was said. The live transcript stays unchanged.</p>
        <SelectField label="Speaker for statement 1" defaultValue="patient">
          <option value="">Keep original attribution</option>
          <option value="patient">Patient</option>
          <option value="practitioner">Clinician</option>
        </SelectField>
        <TextField
          label="Statement 1"
          defaultValue="I take 16 mg."
          hint="Captured · I take 60 mg."
        />
        <p>Statement 2 · Excluded from draft</p>
        <Button variant="ghost">Restore</Button>
        <p>Statement 3 · Clinician · Review on Monday.</p>
        <Button variant="secondary">Regenerate draft</Button>
      </Card>
      <Card>
        <h2 className="cf-heading">Section evidence</h2>
        <Alert tone="warning">
          Check the dose and units. The same numeric dose was not found in the linked speech.
        </Alert>
        <p>Patient (reviewed) · Room mic · I take 16 mg.</p>
        <p>Captured · I take 60 mg.</p>
      </Card>
      <Alert tone="warning">
        The selected speech is no longer available. Review the current transcript before
        drafting.
      </Alert>
    </Page>
  ),
};

export const ClinicalWorkspace: Story = {
  render: () => <WorkspaceExample />,
};

function WorkspaceExample() {
  const [mode, setMode] = useState('Split view');
  const [panel, setPanel] = useState('Clinical note');
  const [notes, setNotes] = useState('Sleep improved since the last visit.');
  const [summary, setSummary] = useState('');
  const [granted, setGranted] = useState(true);
  return (
    <Page title="Clinical workspace">
      <div className="story-modes" role="group" aria-label="Workspace layout">
        {['Split view', 'Video focus', 'Chart focus'].map((name) => (
          <Toggle key={name} pressed={mode === name} onClick={() => setMode(name)}>
            {name}
          </Toggle>
        ))}
      </div>
      <div className="story-clinical" data-mode={mode}>
        <div>
          <h2 className="cf-heading">River Demo</h2>
          <p>Video consultation · 10:30 am Sydney</p>
          <Badge tone={granted ? 'success' : 'neutral'}>
            {granted ? 'Consent given' : 'Manual notes'}
          </Badge>
          <p>Sample visit. No devices connected.</p>
          {mode === 'Video focus' && (
            <Button onClick={() => setMode('Split view')}>Open notes</Button>
          )}
        </div>
        {mode !== 'Video focus' && (
          <Card>
            <div className="story-modes" role="group" aria-label="Visit documents">
              {['Clinical note', 'For patient', 'Intake'].map((name) => (
                <Button
                  key={name}
                  variant={panel === name ? 'primary' : 'ghost'}
                  aria-pressed={panel === name}
                  onClick={() => setPanel(name)}
                >
                  {name}
                </Button>
              ))}
            </div>
            {panel === 'Clinical note' ? (
              <TextField
                label="Internal notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                hint="Only you can read these notes."
              />
            ) : panel === 'For patient' ? (
              <TextField
                label="Consultation summary"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                hint="Shared on completion."
              />
            ) : (
              <p>Reason for visit · Sleep review</p>
            )}
          </Card>
        )}
        {granted ? (
          <div>
            <h2 className="cf-heading">Live transcript</h2>
            <p>Patient · I sleep about six hours now.</p>
          </div>
        ) : (
          <Alert tone="warning">Consent withdrawn. Continue with manual notes.</Alert>
        )}
      </div>
      <Button variant="secondary" onClick={() => setGranted(!granted)}>
        {granted ? 'Simulate withdrawal' : 'Reset example'}
      </Button>
    </Page>
  );
}

export const VideoConsultation: Story = {
  render: () => <VideoStates />,
};

function VideoStates() {
  const [state, setState] = useState('Ready');
  return (
    <Card>
      <h2 className="cf-heading">Video consultation</h2>
      <p>Training only. Device access stays off in this story.</p>
      <SelectField
        label="Video state"
        value={state}
        onChange={(event) => setState(event.target.value)}
      >
        {['Ready', 'Preview', 'Connected', 'Device unavailable', 'Ended'].map((label) => (
          <option key={label}>{label}</option>
        ))}
      </SelectField>
      {state === 'Device unavailable' && (
        <Alert tone="warning">Check device permissions and try again.</Alert>
      )}
      {state === 'Preview' && <p>Only you can see this preview.</p>}
      {state === 'Connected' && <p role="status">Connected to Dr Mia Chen</p>}
      {state === 'Ended' ? (
        <p>Video ended. Your consultation is still open.</p>
      ) : state === 'Connected' ? (
        <Button variant="secondary" onClick={() => setState('Ready')}>
          Leave video
        </Button>
      ) : (
        <Button onClick={() => setState(state === 'Preview' ? 'Connected' : 'Preview')}>
          {state === 'Preview' ? 'Join video' : 'Check devices'}
        </Button>
      )}
    </Card>
  );
}
export const HostedLogin: Story = {
  render: () => (
    <Page title="Sign in">
      <Card>
        <SelectField label="Clinic" defaultValue="north">
          <option value="north">North clinic</option>
          <option value="south">South clinic</option>
        </SelectField>
        <Button>Continue with Auth0</Button>
        <Alert tone="danger">Unable to start sign-in. Try again.</Alert>
      </Card>
    </Page>
  ),
};

export const StaffInvitation: Story = {
  render: () => (
    <Page title="Team access">
      <Card>
        <h2 className="cf-heading">Taylor Hall</h2>
        <Badge>Awaiting verification</Badge>
        <p>An identity administrator must verify this staff member before sign-in.</p>
        <Dialog
          title="Withdraw invitation?"
          description="Taylor Hall · Reception"
          trigger={<Button variant="secondary">Withdraw invitation</Button>}
          confirm="Withdraw invitation"
          cancel="Cancel"
          destructive
          onConfirm={() => {}}
        >
          <p>Stops this invitation from being activated.</p>
        </Dialog>
      </Card>
      <Card>
        <h2 className="cf-heading">Morgan Lee</h2>
        <Badge>Suspended</Badge>
        <Alert tone="warning">
          Two open visits. Arrange cover before removing this clinician.
        </Alert>
        <Button variant="secondary">Restore access</Button>
      </Card>
    </Page>
  ),
};
