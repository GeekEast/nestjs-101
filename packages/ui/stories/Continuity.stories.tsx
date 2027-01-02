import type { Meta, StoryObj } from '@storybook/react-vite';
import { Badge, Button, Alert } from '../src';
export default { title: 'Patterns/Continuity' } satisfies Meta;
export const Review: StoryObj = {
  render: () => (
    <section>
      <Badge tone="warning">Awaiting review</Badge>
      <h2>Test result received</h2>
      <p>Share your review with the patient.</p>
      <Button>Share review</Button>
    </section>
  ),
};
export const Exception: StoryObj = {
  render: () => (
    <section>
      <Alert tone="warning">
        Provider confirmation missing. Check the test payment and permissions before retrying.
      </Alert>
      <Button variant="secondary">Retry reconciliation</Button>
    </section>
  ),
};
export const OfferedCover: StoryObj = {
  render: () => (
    <section>
      <Badge tone="warning">Overdue</Badge>
      <h2>Cover requested</h2>
      <p>Dr Alex Field · Respond by 3 pm Sydney time</p>
      <p>Cover grants access to this item only.</p>
      <Button>Accept cover</Button>
      <Button variant="secondary">Decline offer</Button>
    </section>
  ),
};
export const PatientReceipt: StoryObj = {
  render: () => (
    <section>
      <h2>Confirm receipt</h2>
      <p>Your clinician would like to discuss this review with you.</p>
      <Button>Confirm receipt</Button>
      <Button variant="secondary">Request a discussion</Button>
    </section>
  ),
};
export const Unowned: StoryObj = {
  render: () => (
    <section>
      <Alert tone="warning">
        Cover has ended. An active clinician needs to accept this item.
      </Alert>
      <Button>Offer cover</Button>
    </section>
  ),
};
export const ReleasedTime: StoryObj = {
  render: () => (
    <section>
      <Badge tone="warning">On hold</Badge>
      <h2>A time has opened up</h2>
      <p>General consultation · Video · Dr Lee</p>
      <p>Tue 6 Feb, 10 am · $80.00 AUD</p>
      <p>Reply by 9:35 am Sydney time. Existing visits will stay booked.</p>
      <Button>Review offer</Button>
    </section>
  ),
};
export const ExpiredOffer: StoryObj = {
  render: () => (
    <section>
      <Alert tone="warning">Offer expired. Your existing visits are unchanged.</Alert>
      <Button variant="secondary">Join waitlist</Button>
    </section>
  ),
};

export const FileChecks: StoryObj = {
  render: () => (
    <section>
      <h2>Visit files</h2>
      <p>PDF · 155 KB · Dr Lee</p>
      <Badge tone="warning">Checking file</Badge>
      <p>Downloads are locked until the file passes the safety checks.</p>
      <Button variant="secondary">Withdraw</Button>
    </section>
  ),
};
export const FileReview: StoryObj = {
  render: () => (
    <section>
      <Badge tone="warning">Awaiting review</Badge>
      <h2>Alex Field</h2>
      <p>Download and review the document before sharing it with the patient.</p>
      <Button variant="secondary">Download</Button>
      <Button disabled>Share with patient</Button>
    </section>
  ),
};
export const WithdrawnFile: StoryObj = {
  render: () => (
    <section>
      <h2>Withdrawn</h2>
      <p>The online copy was removed. Previous downloads cannot be recalled.</p>
      <Button variant="secondary">Send a file</Button>
    </section>
  ),
};
