import type { Meta, StoryObj } from '@storybook/react-vite';
import { TextField } from '../src';

const meta = {
  title: 'CareFlow/Components/Text field',
  component: TextField,
  args: {
    label: 'Display name',
    hint: 'Shown on your profile.',
    error: '',
    placeholder: 'Jamie Davis',
  },
  argTypes: {
    label: { control: 'text' },
    hint: { control: 'text' },
    error: { control: 'text' },
  },
} satisfies Meta<typeof TextField>;

export default meta;
type Story = StoryObj<typeof meta>;
export const Playground: Story = {};
export const Invalid: Story = { args: { error: 'Enter your display name.' } };
