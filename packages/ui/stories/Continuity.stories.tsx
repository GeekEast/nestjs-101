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
