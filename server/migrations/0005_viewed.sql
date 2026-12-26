-- When each link's invoice was first seen in a browser, so it's an event only once.
ALTER TABLE invoice_links ADD COLUMN viewed_at TEXT CHECK (viewed_at GLOB '????-??-??T??:??:??.???Z');
