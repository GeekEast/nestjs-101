import type { Meta, StoryObj } from '@storybook/react-vite';
import { Alert, Badge, Card, Button } from '../src';
import './stories.css';

export default { title: 'CareFlow/Support' } satisfies Meta;
type Story = StoryObj;

export const Waiting: Story = {
  render: () => (
    <Card className="grid gap-4">
      <div>
        <Badge tone="success">Waiting</Badge>
      </div>
      <h2 className="cf-heading">River Demo</h2>
      <span>10:30 am · In person · North clinic</span>
      <Alert tone="success">Checked in. Waiting for the clinician.</Alert>
    </Card>
  ),
};
export const Recall: Story = {
  render: () => (
    <Card className="grid gap-4">
      <div>
        <Badge tone="warning">Help requested</Badge>
      </div>
      <h2 className="cf-heading">Jamie Lee</h2>
      <p>General consultation · Dr Mia Chen</p>
      <p>13–17 Jan · Video or in person</p>
      <Alert>The patient asked for help finding a time.</Alert>
      <div className="flex flex-wrap gap-3">
        <Button>Find a time</Button>
        <Button variant="secondary">Log contact</Button>
      </div>
    </Card>
  ),
};
export const OutsideDates: Story = {
  render: () => (
    <Card className="grid gap-4">
      <h2 className="cf-heading">Review your booking</h2>
      <p>18 Jan · 10:30 am · Sydney time</p>
      <p>Video · Dr Mia Chen</p>
      <Alert tone="warning">Outside the recommended dates. You can still book this time.</Alert>
      <div className="flex flex-wrap gap-3">
        <Button>Confirm booking</Button>
        <Button variant="secondary">Change selection</Button>
      </div>
    </Card>
  ),
};
export const BillingReview: Story = {
  render: () => (
    <Card className="grid gap-4">
      <div>
        <Badge tone="warning">Review requested</Badge>
      </div>
      <h2 className="cf-heading">Simulated payment · $65.00</h2>
      <p>Duplicate charge</p>
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary">Mark reviewed</Button>
        <Button variant="danger">Refund simulated payment</Button>
      </div>
    </Card>
  ),
};
