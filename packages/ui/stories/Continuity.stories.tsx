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
