const PRICE_PER_CYL = 950;
const fmt = (n) => "₹" + Number(n || 0).toFixed(2);
const nowISO = () => new Date().toISOString();
const genId = (p) => p + Math.random().toString(36).slice(2, 9);
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const badge = (s) => {
  const cls =
    {
      pending: "pending",
      approved: "approved",
      denied: "denied",
      delivered: "delivered",
    }[s] || "pending";
  return `<span class="pill ${cls}">${s}</span>`;
};
const toast = (msg) => {
  const t = $("#toast");
  t.textContent = msg;
  t.style.display = "block";
  setTimeout(() => (t.style.display = "none"), 2000);
};

/**** Data Layer (LocalStorage) ****/
const NS = "gas-agency-separate-auth-v2-single-file";
const DefaultState = {
  users: {},
  admins: {
    "admin@demo.com": {
      email: "admin@demo.com",
      name: "Demo Admin",
      password: "demo123",
      role: "admin",
      createdAt: nowISO(),
    },
  },
  bookings: {},
  logs: [],
};
let state = JSON.parse(localStorage.getItem(NS) || "null") || DefaultState;
const save = () => localStorage.setItem(NS, JSON.stringify(state));

const Store = {
  reset() {
    state = JSON.parse(JSON.stringify(DefaultState));
    save();
  },
  // Users
  getUser(email) {
    return state.users[email] || null;
  },
  upsertUser(u) {
    state.users[u.email] = { ...(state.users[u.email] || {}), ...u };
    save();
  },
  // Admins
  getAdmin(email) {
    return state.admins[email] || null;
  },
  upsertAdmin(a) {
    state.admins[a.email] = { ...(state.admins[a.email] || {}), ...a };
    save();
  },
  // Inbox
  addInbox(email, subject, body) {
    const u = state.users[email];
    if (!u) return;
    (u.inbox ||= []).unshift({ id: genId("m_"), at: nowISO(), subject, body });
    save();
  },
  // Bookings
  createBooking({ userEmail, quantity, type, method }) {
    const id = genId("bk_");
    state.bookings[id] = {
      id,
      userEmail,
      quantity,
      type,
      pricePerUnit: PRICE_PER_CYL,
      amount: +(quantity * PRICE_PER_CYL).toFixed(2),
      status: "pending",
      payment: { method, status: method === "PAYTM_QR" ? "unpaid" : "unpaid" },
      createdAt: nowISO(),
      updatedAt: nowISO(),
    };
    this.log({
      actor: userEmail,
      type: "BOOKING_CREATED",
      target: `bookings/${id}`,
      message: `${type} x${quantity}`,
    });
    this.addInbox(
      userEmail,
      "Booking Received",
      `Your booking ${id} is pending approval.`
    );
    save();
    return state.bookings[id];
  },
  myBookings(userEmail) {
    return Object.values(state.bookings)
      .filter((b) => b.userEmail === userEmail)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  listPending() {
    return Object.values(state.bookings)
      .filter((b) => b.status === "pending")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  setStatus(id, status) {
    const b = state.bookings[id];
    if (!b) return;
    b.status = status;
    b.updatedAt = nowISO();
    if (status === "delivered" && b.payment.status !== "paid") {
      const u = state.users[b.userEmail];
      u.balance = +(Number(u.balance || 0) + Number(b.amount)).toFixed(2);
    }
    this.log({
      actor: session?.actor || "system",
      type: "BOOKING_STATUS",
      target: `bookings/${id}`,
      message: status,
    });
    this.addInbox(
      b.userEmail,
      "Booking Update",
      `Your booking ${id} is now ${status}.`
    );
    save();
  },
  markPaid(id, upiTxnId) {
    const b = state.bookings[id];
    if (!b) return;
    b.payment = { method: "PAYTM_QR", status: "paid", upiTxnId };
    b.updatedAt = nowISO();
    this.log({
      actor: session?.actor || "system",
      type: "PAYMENT_RECORDED",
      target: `bookings/${id}`,
      message: upiTxnId,
    });
    this.addInbox(
      b.userEmail,
      "Payment Acknowledged",
      `Payment for ${id} recorded. UPI: ${upiTxnId}`
    );
    save();
  },
  log(e) {
    state.logs.unshift({ id: genId("log_"), at: nowISO(), ...e });
    save();
  },
  logs() {
    return state.logs.slice(0, 200);
  },
};

/**** Session ****/
let session = JSON.parse(sessionStorage.getItem("gas-session") || "null");
function setSession(s) {
  session = s;
  sessionStorage.setItem("gas-session", JSON.stringify(s));
}
function clearSession() {
  session = null;
  sessionStorage.removeItem("gas-session");
}

/**** UI Helpers ****/
const show = (id, on = true) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.style.display = on ? el.dataset.display || "block" : "none";
};
const go = (screen) => {
  // hide all high-level screens
  [
    "page-landing",
    "page-user-auth",
    "page-user",
    "page-admin-auth",
    "page-admin",
  ].forEach((id) => show(id, false));
  show(screen, true);
  // header buttons
  $("#btnHome").style.display =
    screen === "page-landing" ? "none" : "inline-block";
};

/**** Landing navigation ****/
$("#goUser").addEventListener("click", (e) => {
  e.preventDefault();
  go("page-user-auth");
});
$("#goAdmin").addEventListener("click", (e) => {
  e.preventDefault();
  go("page-admin-auth");
});
$("#btnHome").addEventListener("click", () => {
  go("page-landing");
});

/**** Tabs inside User auth card ****/
$$(".tab").forEach((t) => {
  t.addEventListener("click", () => {
    $$(".tab").forEach((x) => x.classList.remove("active"));
    t.classList.add("active");
    const to = t.dataset.tab;
    ["ureg", "ulog"].forEach((x) => show(x, x === to));
  });
});

/**** AUTH: User Register ****/
$("#userRegister").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const data = Object.fromEntries(fd.entries());
  if (!/^\d{10}$/.test(data.phone)) return alert("Phone must be 10 digits");
  if (Store.getUser(data.email)) return alert("Email already registered");
  Store.upsertUser({
    ...data,
    role: "user",
    balance: 0,
    createdAt: nowISO(),
    inbox: [],
  });
  toast("Registered! Please login as User.");
  document.querySelector('.tab[data-tab="ulog"]').click();
});

/**** AUTH: User Login ****/
$("#userLogin").addEventListener("submit", (e) => {
  e.preventDefault();
  const email = e.target.email.value.trim();
  const password = e.target.password.value;
  const u = Store.getUser(email);
  if (!u || u.password !== password) return alert("Invalid credentials");
  setSession({ role: "user", actor: email, name: u.name });
  $("#whoami").textContent = `${u.name} (user)`;
  $("#btnLogout").style.display = "inline-block";
  go("page-user");
  renderUser();
});

/**** AUTH: Admin Login ****/
$("#adminLogin").addEventListener("submit", (e) => {
  e.preventDefault();
  const email = e.target.email.value.trim();
  const password = e.target.password.value;
  const a = Store.getAdmin(email);
  if (!a || a.password !== password) return alert("Invalid admin credentials");
  setSession({ role: "admin", actor: email, name: a.name || "Admin" });
  $("#whoami").textContent = `${a.name || "Admin"} (admin)`;
  $("#btnLogout").style.display = "inline-block";
  go("page-admin");
  renderAdmin();
});

/**** Logout ****/
$("#btnLogout").addEventListener("click", () => {
  clearSession();
  location.reload();
});

/**** USER APP ****/
function drawFakeQR(amount) {
  const c = $("#qrCanvas");
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#000";
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if ((x * y + x + y + amount) % 3 === 0)
        ctx.fillRect(x * 10, y * 10, 8, 8);
    }
  }
  ctx.fillRect(8, 8, 40, 40);
  ctx.clearRect(16, 16, 24, 24);
}

function renderUser() {
  const u = Store.getUser(session.actor);
  if (!u) return;
  $("#whoami").textContent = `${u.name} (user)`;
  $("#balance").textContent = fmt(u.balance || 0);
  const rows = Store.myBookings(u.email)
    .map(
      (b) => `
        <tr>
          <td>${b.id}</td>
          <td>${b.quantity}</td>
          <td>${b.type}</td>
          <td>${badge(b.status)}</td>
          <td>${fmt(b.amount)}</td>
          <td>${b.payment.status === "paid" ? "Paid" : "Unpaid"}</td>
        </tr>`
    )
    .join("");
  $("#tbodyHistory").innerHTML =
    rows || `<tr><td colspan="6" class="muted">No bookings yet.</td></tr>`;
  $("#inbox").innerHTML =
    (u.inbox || [])
      .map(
        (m) => `
        <div><b>${m.subject}</b>
          <div class="muted">${new Date(m.at).toLocaleString()}</div>
          <div>${m.body}</div>
          <hr style="opacity:.1">
        </div>`
      )
      .join("") || '<div class="muted">Inbox empty.</div>';
}

// User nav
$$(".nav [data-uview]").forEach((b) => {
  b.addEventListener("click", () => {
    $$(".nav [data-uview]").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    const v = b.dataset.uview;
    show("u-booking", v === "booking");
    show("u-about", v === "about");
  });
});

// Booking handler
$("#bookForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const quantity = Number(fd.get("quantity"));
  const type = fd.get("type");
  const method = fd.get("method");
  const b = Store.createBooking({
    userEmail: session.actor,
    quantity,
    type,
    method,
  });
  toast("Booking created: " + b.id + " — Email sent");
  if (method === "PAYTM_QR") {
    $("#payBookingId").value = b.id;
    drawFakeQR(b.amount);
    show("paytmBox", true);
  } else {
    show("paytmBox", false);
  }
  e.target.reset();
  renderUser();
});

// Enforce UPI txn id when marking paid
$("#btnMarkPaid").addEventListener("click", () => {
  const id = $("#payBookingId").value;
  const upi = $("#upiTxn").value.trim();
  if (!upi) {
    $("#upiError").style.display = "block";
    return;
  }
  $("#upiError").style.display = "none";
  Store.markPaid(id, upi);
  toast("Payment recorded for " + id);
  show("paytmBox", false);
  renderUser();
});

/**** ADMIN APP ****/
function renderAdmin() {
  $("#tbodyPending").innerHTML =
    Store.listPending()
      .map(
        (b) => `
        <tr>
          <td>${b.id}</td>
          <td>${b.userEmail}</td>
          <td>${b.quantity}</td>
          <td>${b.type}</td>
          <td>${fmt(b.amount)}</td>
          <td>
            <button class="btn ok" data-act="approve" data-id="${
              b.id
            }">Approve</button>
            <button class="btn bad" data-act="deny" data-id="${
              b.id
            }">Deny</button>
            <button class="btn ghost" data-act="deliver" data-id="${
              b.id
            }">Mark Delivered</button>
          </td>
        </tr>`
      )
      .join("") ||
    `<tr><td colspan="6" class="muted">Nothing pending.</td></tr>`;
  $("#tbodyLogs").innerHTML =
    Store.logs()
      .map(
        (l) => `
        <tr>
          <td>${new Date(l.at).toLocaleString()}</td>
          <td>${l.actor}</td>
          <td>${l.type}</td>
          <td>${l.target || "-"}</td>
          <td>${l.message || ""}</td>
        </tr>`
      )
      .join("") || `<tr><td colspan="5" class="muted">No logs yet.</td></tr>`;
}

// Admin nav
$$(".nav [data-aview]").forEach((b) => {
  b.addEventListener("click", () => {
    $$(".nav [data-aview]").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    const v = b.dataset.aview;
    show("a-requests", v === "requests");
    show("a-logs", v === "logs");
  });
});

// Admin actions
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const act = btn.dataset.act;
  const id = btn.dataset.id;
  if (!act || !id) return;
  if (session?.role !== "admin") return alert("Admin only");
  if (act === "approve") Store.setStatus(id, "approved");
  if (act === "deny") Store.setStatus(id, "denied");
  if (act === "deliver") Store.setStatus(id, "delivered");
  toast("Updated " + id);
  renderAdmin();
});

/**** BOOT ****/
(function boot() {
  if (session) {
    $("#btnLogout").style.display = "inline-block";
    if (session.role === "admin") {
      go("page-admin");
      renderAdmin();
      $("#whoami").textContent = `${session.name || "Admin"} (admin)`;
    } else {
      go("page-user");
      renderUser();
      $("#whoami").textContent = `${session.name || "User"} (user)`;
    }
  } else {
    go("page-landing");
  }
})();
