import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import api from '../../api/client';
import { ReportBug } from './ReportBug';

function renderPage() {
  return render(<MemoryRouter><ReportBug /></MemoryRouter>);
}

describe('Report a bug', () => {
  afterEach(() => vi.restoreAllMocks());

  it('blocks a bug with no summary, description or steps, and sends nothing', async () => {
    const create = vi.spyOn(api.bugReports, 'create').mockResolvedValue('r1');
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText('Add a short summary')).toBeInTheDocument();
    expect(screen.getByText('Describe what happened')).toBeInTheDocument();
    expect(screen.getByText('Say what you did just before the bug')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('a suggestion hides the steps field', async () => {
    renderPage();
    await userEvent.click(screen.getByLabelText('Suggestion / feedback'));
    expect(screen.queryByLabelText(/Steps to reproduce/)).not.toBeInTheDocument();
  });

  it('sends the report with the app version and files as base64', async () => {
    const create = vi.spyOn(api.bugReports, 'create').mockResolvedValue('abcdef12-3456');
    const { container } = renderPage();
    await userEvent.type(screen.getByLabelText('Summary'), 'Door will not open');
    await userEvent.type(screen.getByLabelText('Description'), 'Nothing happens on click.');
    await userEvent.type(screen.getByLabelText(/Steps to reproduce/), 'Clicked Open.');
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'combat');
    const file = new File(['hello'], 'shot.png', { type: 'image/png' });
    await userEvent.upload(container.querySelector('input[type="file"]')!, file);
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));

    expect(await screen.findByText(/Your report was sent \(reference abcdef12\)/)).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      type: 'bug', summary: 'Door will not open', category: 'combat', appVersion: __APP_VERSION__, importance: null,
      attachments: [{ fileName: 'shot.png', contentType: 'image/png', base64: btoa('hello') }],
    }));
  });

  it('refuses a file over 5 MB before sending', async () => {
    const create = vi.spyOn(api.bugReports, 'create').mockResolvedValue('r1');
    const { container } = renderPage();
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.mp4', { type: 'video/mp4' });
    await userEvent.upload(container.querySelector('input[type="file"]')!, big);
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('big.mp4 is over 5 MB.');
    expect(create).not.toHaveBeenCalled();
  });
});
