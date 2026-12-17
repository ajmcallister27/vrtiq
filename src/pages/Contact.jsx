// In-app contact page wrapper.

import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import ContactForm from '@/components/ContactForm';

export default function Contact() {
  return (
    <div className="mx-auto max-w-2xl px-4 pt-6 pb-10 lg:px-6" data-testid="app-contact-page">
      <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink">
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to at a glance
      </Link>
      <div className="mt-4">
        <ContactForm />
      </div>
    </div>
  );
}
