import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LedgerRow, Tome } from '../../components/Tome/Tome';
import { DesktopCampaignModal } from '../../components/DesktopCampaignModal/DesktopCampaignModal';
import { LicenseModal } from '../../components/LicenseModal/LicenseModal';
import { Button } from '../../components/Button/Button';
import { CLIENT_URL, redirectToClientCreate } from '../../createCampaignHandoff';
import { PRODUCTS } from '../../data/products';
import { consumePendingCampaignTags, writePendingCampaignTags } from '../Signup/journeySession';
import { readUserSession } from '../../api/userSession';
import api from '../../api/client';

interface ProfileLocationState {
  desktopCampaignTags?: string[];
}

function planName(products: string[] | null): string {
  if (products === null) return 'Loading…';
  if (products.length === 0) return 'None yet';
  return products.map(code => PRODUCTS.find(p => p.id === code)?.title ?? code).join(' + ');
}

export function Profile() {
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as ProfileLocationState | null;
  const [desktopModalTags, setDesktopModalTags] = useState<string[] | null>(state?.desktopCampaignTags ?? null);
  const [licenseModalOpen, setLicenseModalOpen] = useState(false);
  const [me, setMe] = useState(readUserSession());
  const products = me?.products ?? null;

  // "Create Campaign" clicked before signing up: once they've paid (payments sends them back
  // here), continue into the campaign flow for whichever product they now own.
  function continuePendingCampaign(owned: string[]) {
    const tags = consumePendingCampaignTags();
    if (!tags.length) return;
    if (owned.includes('cloud')) redirectToClientCreate(tags);
    else if (owned.includes('desktop')) setDesktopModalTags(tags);
    else writePendingCampaignTags(tags); // not paid yet — keep them for later
  }

  // Always re-fetch here (the cached copy may predate a purchase made on the payments site).
  useEffect(() => {
    api.auth.me()
      .then(user => {
        setMe(user);
        continuePendingCampaign(user.products);
      })
      .catch(() => setMe({ firstName: '', lastName: '', email: '', products: [], permissions: [] }));
  }, []);

  async function logOut() {
    await api.auth.logout().catch(() => {});
    navigate('/login');
  }

  return (
    <>
      <Tome title={me?.firstName ? `${me.firstName} ${me.lastName}`.trim() : 'Profile'} subtitle={me?.email} permissions={me?.permissions ?? []}>
        <section className="tome--section">
          <h2 className="tome--heading">Your plan</h2>
          <dl className="ledger">
            <LedgerRow label="Plan">{planName(products)}</LedgerRow>
          </dl>
          <div className="tome--actions">
            <Link className="btn btn--outline btn--primary btn--md" to="/products">Change plan</Link>
            <Link className="btn btn--outline btn--primary btn--md" to="/profile/billing">Payments and refunds</Link>
          </div>
        </section>

        <section className="tome--section">
          <h2 className="tome--heading">Play</h2>
          <p className="tome--text">Open the app to run or join a campaign.</p>
          <a className="btn btn--fill btn--primary btn--md" href={CLIENT_URL}>Play</a>
        </section>

        <section className="tome--section">
          <h2 className="tome--heading">License</h2>
          <p className="tome--text">The license key the desktop app asks for.</p>
          <Button variant="outline" onClick={() => setLicenseModalOpen(true)}>Show license</Button>
        </section>

        <section className="tome--section">
          <h2 className="tome--heading">Log out</h2>
          <p className="tome--text">Sign out of this account on this device.</p>
          <Button variant="outline" color="danger" onClick={logOut}>Log out</Button>
        </section>
      </Tome>

      {desktopModalTags && (
        <DesktopCampaignModal tags={desktopModalTags} onClose={() => setDesktopModalTags(null)} />
      )}
      {licenseModalOpen && <LicenseModal onClose={() => setLicenseModalOpen(false)} />}
    </>
  );
}
