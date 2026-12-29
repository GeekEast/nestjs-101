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
