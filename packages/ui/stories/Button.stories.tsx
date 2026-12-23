import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '../src';

const meta = {
  title: 'CareFlow/Components/Button',
  component: Button,
  args: { children: 'Continue', variant: 'primary', disabled: false },
  argTypes: {
    variant: { control: 'inline-radio', options: ['primary', 'secondary', 'ghost', 'danger'] },
    size: { control: false },
    children: { control: 'text' },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;
export const Playground: Story = {};
export const Destructive: Story = { args: { variant: 'danger', children: 'Discard draft' } };
export const Unavailable: Story = { args: { disabled: true } };
