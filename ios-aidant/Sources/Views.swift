import SwiftUI
import UIKit
import UserNotifications

enum Theme {
    static let background = Color(red: 0.06, green: 0.09, blue: 0.16)
    static let card = Color(red: 0.11, green: 0.15, blue: 0.24)
    static let accent = Color(red: 0.96, green: 0.62, blue: 0.04)
    static let success = Color(red: 0.13, green: 0.77, blue: 0.37)
    static let danger = Color(red: 0.94, green: 0.27, blue: 0.27)
    static let muted = Color.white.opacity(0.65)
}

struct RootView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        ZStack(alignment: .top) {
            Theme.background.ignoresSafeArea()
            if model.links.isEmpty {
                WelcomeView()
            } else {
                MainTabs()
            }
            if let banner = model.banner {
                Text(banner)
                    .font(.callout.weight(.semibold))
                    .padding(.horizontal, 16).padding(.vertical, 12)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.accent.opacity(0.6)))
                    .padding(.horizontal, 16).padding(.top, 8)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .accessibilityAddTraits(.isStaticText)
            }
        }
        .animation(.easeInOut, value: model.banner)
        .fullScreenCover(item: $model.activeAlert) { alert in
            AlarmView(alert: alert)
        }
        .tint(Theme.accent)
    }
}

// MARK: - First launch

struct WelcomeView: View {
    @EnvironmentObject var model: AppModel
    @State private var linkText = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Image(systemName: "bell.badge.fill")
                    .font(.system(size: 54))
                    .foregroundStyle(Theme.accent)
                    .padding(.top, 30)
                Text("Ma Voix Aidant")
                    .font(.largeTitle.bold())
                Text("Recevez les appels de la personne que vous aidez, même téléphone verrouillé.")
                    .font(.title3)
                    .foregroundStyle(Theme.muted)

                Step(number: 1, title: "Autoriser les notifications", text: "Les appels arrivent par notification avec un son d'alarme.") {
                    Button(action: model.requestNotifications) {
                        Label(model.notificationStatus == .authorized ? "Notifications autorisées" : "Autoriser", systemImage: model.notificationStatus == .authorized ? "checkmark.circle.fill" : "bell")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(BigButton(color: model.notificationStatus == .authorized ? Theme.success : Theme.accent))
                }

                Step(number: 2, title: "Ajouter le lien du patient", text: "Dans Ma Voix, le patient partage son « lien aidant ». Ouvrez-le sur cet iPhone, ou copiez-le puis appuyez sur Coller.") {
                    Button {
                        model.addLink(from: UIPasteboard.general.string ?? "")
                    } label: {
                        Label("Coller le lien", systemImage: "doc.on.clipboard").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(BigButton(color: Theme.accent))
                    TextField("ou tapez le lien ici", text: $linkText)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                        .padding(14)
                        .background(Theme.background, in: RoundedRectangle(cornerRadius: 12))
                        .submitLabel(.done)
                        .onSubmit { model.addLink(from: linkText) }
                    if !linkText.isEmpty {
                        Button("Enregistrer ce lien") { model.addLink(from: linkText) }
                            .buttonStyle(BigButton(color: Theme.success))
                    }
                }
            }
            .padding(20)
        }
        .onAppear(perform: model.refreshNotificationSettings)
    }
}

struct Step<Content: View>: View {
    let number: Int
    let title: String
    let text: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Text("\(number)")
                    .font(.headline)
                    .frame(width: 30, height: 30)
                    .background(Theme.accent, in: Circle())
                    .foregroundStyle(.black)
                Text(title).font(.title3.bold())
            }
            Text(text).foregroundStyle(Theme.muted)
            content
        }
        .padding(16)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
    }
}

struct BigButton: ButtonStyle {
    var color: Color
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .padding(.vertical, 16).padding(.horizontal, 18)
            .frame(maxWidth: .infinity)
            .background(color.opacity(configuration.isPressed ? 0.7 : 1), in: RoundedRectangle(cornerRadius: 14))
            .foregroundStyle(color == Theme.accent ? Color.black : Color.white)
    }
}

// MARK: - Tabs

struct MainTabs: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        TabView(selection: $model.selectedTab) {
            HomeView()
                .tabItem { Label("Accueil", systemImage: "bell.fill") }
                .tag(0)
            MessagesView()
                .tabItem { Label("Messages", systemImage: "bubble.left.and.bubble.right.fill") }
                .badge(model.unreadCount())
                .tag(1)
            PatientsView()
                .tabItem { Label("Patients", systemImage: "person.2.fill") }
                .tag(2)
            SettingsView()
                .tabItem { Label("Réglages", systemImage: "gearshape.fill") }
                .tag(3)
        }
    }
}

struct HomeView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    statusCard
                    if model.notificationStatus != .authorized {
                        WarningCard(text: "Les notifications sont coupées : vous ne recevrez pas les appels quand l'appli est fermée.", button: "Autoriser") {
                            if model.notificationStatus == .denied {
                                openSettings()
                            } else {
                                model.requestNotifications()
                            }
                        }
                    } else if !model.criticalAllowed && !model.timeSensitiveAllowed {
                        WarningCard(text: "Autorisez les « notifications urgentes » dans Réglages pour que les appels passent le mode Concentration.", button: "Ouvrir Réglages") { openSettings() }
                    }
                    Text("Derniers appels").font(.title3.bold()).padding(.top, 6)
                    if model.recentAlerts.isEmpty {
                        Text("Aucun appel ces 7 derniers jours.").foregroundStyle(Theme.muted)
                    }
                    ForEach(model.recentAlerts) { alert in
                        HStack {
                            Image(systemName: "bell.fill").foregroundStyle(Theme.accent)
                            VStack(alignment: .leading) {
                                Text(alert.patientName).font(.headline)
                                Text(alert.message).font(.subheadline).foregroundStyle(Theme.muted)
                            }
                            Spacer()
                            Text(alert.createdAt, style: .relative).font(.caption).foregroundStyle(Theme.muted)
                        }
                        .padding(14)
                        .background(Theme.card, in: RoundedRectangle(cornerRadius: 14))
                    }
                }
                .padding(16)
            }
            .background(Theme.background)
            .navigationTitle("Ma Voix Aidant")
            .refreshable { await model.loadHistory() }
            .task { await model.loadHistory() }
        }
    }

    private var statusCard: some View {
        let watching = model.links.count
        let live = model.connected.count
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Circle().fill(model.notificationStatus == .authorized ? Theme.success : Theme.danger).frame(width: 14, height: 14)
                Text(model.notificationStatus == .authorized ? "Prêt à recevoir les appels" : "Appels non reçus appli fermée")
                    .font(.headline)
            }
            Text("\(watching) patient\(watching > 1 ? "s" : "") suivi\(watching > 1 ? "s" : ""), \(live) connecté\(live > 1 ? "s" : "") en direct.")
                .foregroundStyle(Theme.muted)
            Button(action: model.scheduleTestNotification) {
                Label("Tester un appel", systemImage: "bell.and.waves.left.and.right")
            }
            .buttonStyle(BigButton(color: Theme.accent))
            .padding(.top, 6)
        }
        .padding(16)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
    }
}

struct WarningCard: View {
    let text: String
    let button: String
    let action: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(text, systemImage: "exclamationmark.triangle.fill")
                .foregroundStyle(.white)
            Button(button, action: action).buttonStyle(BigButton(color: Theme.danger))
        }
        .padding(16)
        .background(Theme.danger.opacity(0.18), in: RoundedRectangle(cornerRadius: 18))
    }
}

func openSettings() {
    if let url = URL(string: UIApplication.openSettingsURLString) {
        UIApplication.shared.open(url)
    }
}

// MARK: - Messages

struct MessagesView: View {
    @EnvironmentObject var model: AppModel
    @State private var draft = ""
    @State private var sending = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if model.links.count > 1 {
                    Picker("Patient", selection: Binding(
                        get: { model.selectedLink?.id ?? "" },
                        set: { id in if let link = model.links.first(where: { $0.id == id }) { model.select(link) } }
                    )) {
                        ForEach(model.links) { link in
                            Text(link.name + (model.unreadCount(for: link.id) > 0 ? " •" : "")).tag(link.id)
                        }
                    }
                    .pickerStyle(.segmented)
                    .padding(12)
                }
                if let link = model.selectedLink {
                    conversation(for: link)
                }
            }
            .background(Theme.background)
            .navigationTitle(model.selectedLink?.name ?? "Messages")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    @ViewBuilder
    private func conversation(for link: PatientLink) -> some View {
        let items = model.messages[link.id] ?? []
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 10) {
                    if items.isEmpty {
                        Text(model.connected.contains(link.id) ? "Pas encore de message." : "Connexion au serveur…")
                            .foregroundStyle(Theme.muted).padding(.top, 40)
                    }
                    ForEach(items) { item in
                        MessageBubble(item: item) { model.speak(item) }
                            .id(item.id)
                    }
                }
                .padding(12)
            }
            .onAppear {
                model.markRead(linkId: link.id)
                if let last = items.last { proxy.scrollTo(last.id, anchor: .bottom) }
            }
            .onChange(of: items.count) { _ in
                model.markRead(linkId: link.id)
                if let last = items.last { withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } }
            }
        }
        HStack(spacing: 8) {
            TextField("Écrire au patient", text: $draft, axis: .vertical)
                .lineLimit(1...4)
                .padding(12)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: 14))
            Button {
                let text = draft
                sending = true
                Task {
                    if await model.send(text, to: link) { draft = "" }
                    sending = false
                }
            } label: {
                Image(systemName: "paperplane.fill")
                    .font(.title2)
                    .frame(width: 50, height: 50)
                    .background(Theme.accent, in: Circle())
                    .foregroundStyle(.black)
            }
            .disabled(sending || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityLabel("Envoyer")
        }
        .padding(12)
    }
}

struct MessageBubble: View {
    let item: MessageItem
    let onSpeak: () -> Void

    var body: some View {
        HStack {
            if !item.isIncoming { Spacer(minLength: 40) }
            VStack(alignment: .leading, spacing: 6) {
                if item.isAudio {
                    Button(action: onSpeak) {
                        Label("Écouter le message", systemImage: "speaker.wave.2.fill")
                    }
                    .font(.headline)
                }
                Text(item.message)
                HStack(spacing: 6) {
                    Text(item.createdAt, style: .time)
                    if !item.isIncoming {
                        Text(item.readByUserAt.isEmpty ? (item.deliveredAt.isEmpty ? "Envoyé" : "Reçu") : "Lu")
                    }
                }
                .font(.caption2)
                .foregroundStyle(item.isIncoming ? Theme.muted : Color.black.opacity(0.6))
            }
            .padding(12)
            .background(item.isIncoming ? Theme.card : Theme.accent, in: RoundedRectangle(cornerRadius: 16))
            .foregroundStyle(item.isIncoming ? Color.white : Color.black)
            .onTapGesture { if item.isIncoming { onSpeak() } }
            if item.isIncoming { Spacer(minLength: 40) }
        }
    }
}

// MARK: - Patients

struct PatientsView: View {
    @EnvironmentObject var model: AppModel
    @State private var renaming: PatientLink?
    @State private var newName = ""
    @State private var deleting: PatientLink?
    @State private var linkText = ""

    var body: some View {
        NavigationStack {
            List {
                Section("Patients suivis") {
                    ForEach(model.links) { link in
                        HStack {
                            Circle().fill(model.connected.contains(link.id) ? Theme.success : Color.gray).frame(width: 10, height: 10)
                            Text(link.name).font(.headline)
                            Spacer()
                            Menu {
                                Button("Renommer") { newName = link.name; renaming = link }
                                if let url = link.shareURL {
                                    ShareLink("Partager le lien", item: url)
                                }
                                Button("Supprimer", role: .destructive) { deleting = link }
                            } label: {
                                Image(systemName: "ellipsis.circle").font(.title2)
                            }
                            .accessibilityLabel("Options pour \(link.name)")
                        }
                        .padding(.vertical, 6)
                    }
                }
                Section("Ajouter un patient") {
                    Button {
                        model.addLink(from: UIPasteboard.general.string ?? "")
                    } label: {
                        Label("Coller le lien aidant", systemImage: "doc.on.clipboard")
                    }
                    TextField("ou tapez le lien", text: $linkText)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .onSubmit { model.addLink(from: linkText); linkText = "" }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.background)
            .navigationTitle("Patients")
            .alert("Renommer", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
                TextField("Nom", text: $newName)
                Button("Enregistrer") { if let link = renaming { model.rename(link, to: newName) }; renaming = nil }
                Button("Annuler", role: .cancel) { renaming = nil }
            }
            .confirmationDialog("Supprimer ce patient ?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
                Button("Supprimer", role: .destructive) { if let link = deleting { model.delete(link) }; deleting = nil }
            } message: {
                Text("Vous ne recevrez plus ses appels sur cet iPhone.")
            }
        }
    }
}

// MARK: - Settings

struct SettingsView: View {
    @EnvironmentObject var model: AppModel
    @State private var name = LinkStore.caregiverName

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Votre prénom", text: $name)
                        .onSubmit { model.saveCaregiverName(name) }
                        .onChange(of: name) { value in model.saveCaregiverName(value) }
                } header: {
                    Text("Votre nom")
                } footer: {
                    Text("Le patient le voit sur vos messages.")
                }

                Section("Son de l'alarme") {
                    Picker("Son", selection: Binding(get: { model.alarmSoundId }, set: model.selectSound)) {
                        ForEach(AlarmSound.all) { sound in Text(sound.label).tag(sound.id) }
                    }
                    Button(model.testingSound ? "Arrêter le son" : "Écouter le son", action: model.toggleTestSound)
                    Button("Tester une notification d'appel", action: model.scheduleTestNotification)
                }

                Section {
                    row("Notifications", ok: model.notificationStatus == .authorized)
                    row("Notifications urgentes (passent Concentration)", ok: model.timeSensitiveAllowed)
                    row("Alertes critiques (sonnent en mode silencieux)", ok: model.criticalAllowed)
                    Button("Ouvrir les réglages de l'iPhone", action: openSettings)
                } header: {
                    Text("Recevoir les appels")
                } footer: {
                    Text("Sur iPhone, l'appel arrive par notification avec le son choisi pendant 30 secondes, et revient toutes les 30 secondes pendant 5 minutes tant que personne n'a appuyé sur « J'arrive ». Laissez le volume de sonnerie assez fort.")
                }

                Section("À propos") {
                    Text("Ma Voix Aidant \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")")
                    Link("Confidentialité", destination: URL(string: "https://mavoix-app.fr/confidentialite.html")!)
                    Link("Contact : ma.voix.app@outlook.com", destination: URL(string: "mailto:ma.voix.app@outlook.com")!)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.background)
            .navigationTitle("Réglages")
            .onAppear {
                model.refreshNotificationSettings()
                if name.isEmpty { name = model.caregiverName }
            }
        }
    }

    private func row(_ label: String, ok: Bool) -> some View {
        HStack {
            Text(label)
            Spacer()
            Image(systemName: ok ? "checkmark.circle.fill" : "xmark.circle")
                .foregroundStyle(ok ? Theme.success : Theme.muted)
                .accessibilityLabel(ok ? "activé" : "désactivé")
        }
    }
}

// MARK: - Alarm screen

struct AlarmView: View {
    @EnvironmentObject var model: AppModel
    let alert: AlertItem
    @State private var pulse = false

    var body: some View {
        ZStack {
            Theme.danger.ignoresSafeArea()
            VStack(spacing: 28) {
                Spacer()
                Image(systemName: "bell.fill")
                    .font(.system(size: 110))
                    .scaleEffect(pulse ? 1.12 : 0.92)
                    .animation(.easeInOut(duration: 0.6).repeatForever(), value: pulse)
                Text("\(alert.patientName) vous appelle")
                    .font(.largeTitle.bold())
                    .multilineTextAlignment(.center)
                Text(alert.message)
                    .font(.title2)
                    .multilineTextAlignment(.center)
                Text(alert.createdAt, style: .time).font(.title3)
                Spacer()
                Button(action: model.acknowledgeActiveAlert) {
                    Text("J'arrive")
                        .font(.system(size: 34, weight: .heavy))
                        .frame(maxWidth: .infinity, minHeight: 90)
                        .background(Color.white, in: RoundedRectangle(cornerRadius: 24))
                        .foregroundStyle(Theme.danger)
                }
                Button("Couper le son seulement") { AlarmPlayer.shared.stop() }
                    .font(.headline)
                    .foregroundStyle(.white)
            }
            .foregroundStyle(.white)
            .padding(24)
        }
        .onAppear { pulse = true }
    }
}
