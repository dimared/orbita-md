// OrbitaMD's stable bootstrap. The runtime and editor live in versioned directories.
package main

import (
	"archive/zip"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

var versionPattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$`)

func versionFile(root, name string) (string, error) {
	b, e := os.ReadFile(filepath.Join(root, name))
	if e != nil {
		return "", e
	}
	v := strings.TrimSpace(string(b))
	if !versionPattern.MatchString(v) {
		return "", errors.New("invalid version pointer")
	}
	return v, nil
}
func local(name string) bool {
	return filepath.IsLocal(name) && !strings.ContainsAny(name, "\\:") && filepath.ToSlash(filepath.Clean(name)) == name && name != "."
}
func unpack(root, archive, version string) error {
	if !versionPattern.MatchString(version) {
		return errors.New("invalid release version")
	}
	z, err := zip.OpenReader(archive)
	if err != nil {
		return err
	}
	defer z.Close()
	base := filepath.Join(root, "versions")
	tmp, err := os.MkdirTemp(base, ".install-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	prefix := "versions/" + version + "/"
	var total uint64
	for _, f := range z.File {
		if !strings.HasPrefix(f.Name, prefix) {
			continue
		}
		name := strings.TrimPrefix(f.Name, prefix)
		if !local(name) || !f.Mode().IsRegular() || f.UncompressedSize64 > 512<<20 {
			return errors.New("invalid archive entry")
		}
		total += f.UncompressedSize64
		if total > 1<<30 {
			return errors.New("release is too large")
		}
		target := filepath.Join(tmp, filepath.FromSlash(name))
		if err = os.MkdirAll(filepath.Dir(target), 0755); err != nil {
			return err
		}
		if err = extractFile(f, target); err != nil {
			return err
		}
	}
	for _, name := range []string{nodeName(), "server/index.mjs", "dist/index.html", "installed.json"} {
		if _, err = os.Stat(filepath.Join(tmp, name)); err != nil {
			return err
		}
	}
	target := filepath.Join(base, version)
	if info, e := os.Lstat(target); e == nil {
		// A previous download can have finished before the user closed the editor.
		active, e := versionFile(root, "current")
		if e != nil || active == version || !info.IsDir() {
			return errors.New("version directory is in use")
		}
		cleanVersion(target)
	}
	return os.Rename(tmp, target)
}
func extractFile(f *zip.File, target string) error {
	src, e := f.Open()
	if e != nil {
		return e
	}
	defer src.Close()
	out, e := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600|f.Mode().Perm()&0111)
	if e != nil {
		return e
	}
	_, e = io.Copy(out, src)
	ce := out.Close()
	if e != nil {
		return e
	}
	return ce
}
func nodeName() string {
	if runtime.GOOS == "windows" {
		return "node.exe"
	}
	return "node"
}

// Delete only distribution files which still match their shipped checksum.
func cleanVersion(dir string) {
	manifest := filepath.Join(dir, "installed.json")
	data, e := os.ReadFile(manifest)
	if e != nil {
		return
	}
	var files map[string]string
	if json.Unmarshal(data, &files) != nil {
		return
	}
	for name, want := range files {
		if !local(name) {
			continue
		}
		file := filepath.Join(dir, filepath.FromSlash(name))
		resolved, e := filepath.EvalSymlinks(file)
		if e != nil || resolved != file {
			continue
		}
		f, e := os.Open(file)
		if e != nil {
			continue
		}
		h := sha256.New()
		_, e = io.Copy(h, f)
		f.Close()
		if e == nil && hex.EncodeToString(h.Sum(nil)) == want {
			os.Remove(file)
			for p := filepath.Dir(file); p != dir; p = filepath.Dir(p) {
				if os.Remove(p) != nil {
					break
				}
			}
		}
	}
	os.Remove(manifest)
	os.Remove(dir)
}
func probe(port, id, v string) bool {
	client := http.Client{Timeout: time.Second}
	r, e := client.Get("http://127.0.0.1:" + port + "/api/health")
	if e != nil {
		return false
	}
	defer r.Body.Close()
	var h struct{ App, Instance, Version string }
	return json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&h) == nil && h.App == "orbita-md" && h.Instance == id && h.Version == v
}

// The signed macOS bundle stays read-only. Use the same version store and
// rollback path as portable installations, under the user's Application Support.
func setupBundle(data, resources string) (string, string, error) {
	seed, err := versionFile(resources, "current")
	if err != nil {
		return "", "", err
	}
	root := filepath.Join(data, "runtime-"+runtime.GOARCH)
	if _, err = os.Stat(root); os.IsNotExist(err) {
		if err = os.MkdirAll(data, 0700); err != nil {
			return "", "", err
		}
		stage, err := os.MkdirTemp(data, ".runtime-")
		if err != nil {
			return "", "", err
		}
		defer os.RemoveAll(stage)
		if err = os.Mkdir(filepath.Join(stage, "versions"), 0700); err != nil {
			return "", "", err
		}
		if err = unpack(stage, filepath.Join(resources, "runtime.zip"), seed); err != nil {
			return "", "", err
		}
		if err = os.WriteFile(filepath.Join(stage, "current"), []byte(seed+"\n"), 0600); err != nil {
			return "", "", err
		}
		if err = os.Rename(stage, root); err != nil {
			if _, other := versionFile(root, "current"); other != nil {
				return "", "", err
			}
		}
	} else if err != nil {
		return "", "", err
	}
	return root, seed, nil
}
func newerVersion(a, b string) bool {
	left, right := strings.Split(a, "."), strings.Split(b, ".")
	for i := range left {
		x, _ := strconv.Atoi(left[i])
		y, _ := strconv.Atoi(right[i])
		if x != y {
			return x > y
		}
	}
	return false
}
func run(exe, root, seed, resources, data string) error {
	v, e := versionFile(root, "current")
	if e != nil {
		return e
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	var previous string
	if seed != "" && newerVersion(seed, v) {
		if e = unpack(root, filepath.Join(resources, "runtime.zip"), seed); e != nil {
			return e
		}
		previous, v = v, seed
	}
	for {
		dir := filepath.Join(root, "versions", v)
		id := make([]byte, 16)
		if _, e := rand.Read(id); e != nil {
			return e
		}
		instance := hex.EncodeToString(id)
		args := []string{filepath.Join(dir, "server", "index.mjs")}
		if previous != "" {
			args = append(args, "--no-open")
		} else if len(os.Args) > 1 {
			args = append(args, os.Args[1:]...)
		} else {
			args = append(args, "--open")
		}
		cmd := exec.Command(filepath.Join(dir, nodeName()), args...)
		cmd.Dir = dir
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		cmd.Env = append(os.Environ(), "ORBITA_MD_DATA_DIR="+data, "ORBITA_LAUNCHER="+exe, "ORBITA_INSTANCE="+instance)
		if seed != "" {
			cmd.Env = append(cmd.Env, "ORBITA_RUNTIME_DIR="+root, "ORBITA_MAC_APP="+filepath.Join(filepath.Dir(exe), "OrbitaMD"))
		}
		e = cmd.Start()
		if e != nil {
			if previous != "" {
				log.Println("Restoring", previous, e)
				cleanVersion(dir)
				v, previous = previous, ""
				continue
			}
			return e
		}
		done := make(chan error, 1)
		stopped := make(chan struct{})
		if seed != "" {
			signals := make(chan os.Signal, 1)
			signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
			go func() {
				defer signal.Stop(signals)
				select {
				case <-signals:
					_ = cmd.Process.Signal(syscall.SIGTERM)
				case <-stopped:
				}
			}()
		}
		go func() { result := cmd.Wait(); close(stopped); done <- result }()
		if previous != "" {
			healthy := false
			deadline := time.Now().Add(45 * time.Second)
			for time.Now().Before(deadline) {
				if probe(port, instance, v) {
					healthy = true
					break
				}
				select {
				case <-done:
					goto checked
				case <-time.After(250 * time.Millisecond):
				}
			}
			if !healthy {
				cmd.Process.Kill()
				<-done
			}
		checked:
			if healthy {
				e = os.WriteFile(filepath.Join(root, "current.next"), []byte(v+"\n"), 0600)
				if e == nil {
					e = os.Rename(filepath.Join(root, "current.next"), filepath.Join(root, "current"))
				}
				if e != nil {
					cmd.Process.Kill()
					<-done
					healthy = false
				}
			}
			if !healthy {
				log.Println("Update failed; restoring", previous)
				cleanVersion(dir)
				v, previous = previous, ""
				continue
			}
			cleanVersion(filepath.Join(root, "versions", previous))
			previous = ""
		}
		e = <-done
		if cmd.ProcessState.ExitCode() != 75 {
			return e
		}
		next, e := versionFile(root, "pending")
		if e != nil {
			return e
		}
		os.Remove(filepath.Join(root, "pending"))
		if next == v {
			return errors.New("invalid pending update")
		}
		previous, v = v, next
	}
}
func main() {
	exe, e := os.Executable()
	if e != nil {
		log.Fatal(e)
	}
	exe, e = filepath.EvalSymlinks(exe)
	if e != nil {
		log.Fatal(e)
	}
	root := filepath.Dir(exe)
	data := os.Getenv("ORBITA_MD_DATA_DIR")
	if data == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			log.Fatal(err)
		}
		data = filepath.Join(base, "OrbitaMD")
	}
	var seed, resources string
	if runtime.GOOS == "darwin" && filepath.Base(exe) == "orbita-runtime" {
		resources = filepath.Join(root, "..", "Resources")
		root, seed, e = setupBundle(data, resources)
		if e != nil {
			log.Fatal(e)
		}
	}
	if len(os.Args) == 4 && os.Args[1] == "--unpack" {
		e = unpack(root, os.Args[2], os.Args[3])
	} else {
		e = run(exe, root, seed, resources, data)
	}
	if e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}
